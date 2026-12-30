"""Zwift .zwo files from planned bike workouts, with the coach's messages as on-screen text."""
import json
import os
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple
from xml.sax.saxutils import escape, quoteattr

from .coach_script import ride_messages

# Default user FTP in watts - adjust this as your fitness changes
DEFAULT_FTP = 258


def calculate_power(power_target: Dict[str, Any], ftp: int) -> float:
    """
    Calculate power as a fraction of FTP from various power target formats.

    Ranges use their lower bound here; watts are converted with `ftp`, anything else is a percentage.
    """
    if not isinstance(power_target, dict):
        return 0.5  # Default to 50% FTP if format is unknown

    kind = power_target.get('type')
    if kind == 'percent_ftp':
        return float(power_target.get('value', 50)) / 100.0
    if kind == 'watts':
        return float(power_target.get('value', 125)) / ftp
    if kind == 'range' or (not kind and 'min' in power_target and 'max' in power_target):
        low = float(power_target.get('min', 125))
        return low / ftp if power_target.get('unit') == 'watts' else low / 100.0
    if not kind and 'value' in power_target:
        return float(power_target['value']) / ftp
    return 0.5


def generate_zwift_workout(workout_date: str, workout_name: str, intervals: List[Dict[str, Any]],
                           description: str = "", ftp: int = DEFAULT_FTP, output_dir: Optional[str] = None,
                           week_number: Optional[int] = None,
                           messages: Optional[List[Tuple[int, str]]] = None) -> str:
    """
    Generate a Zwift .zwo file from intervals data.

    Args:
        workout_date: Date of the workout in YYYY-MM-DD format
        workout_name: Name of the workout
        intervals: List of interval dictionaries with power and duration data
        description: Optional workout description
        ftp: System FTP for converting watts to FTP fractions
        output_dir: Directory to save the .zwo file (defaults to current working directory)
        week_number: Optional week number for folder naming (defaults to ISO week of year)
        messages: (second of the ride, text) pairs to show on screen

    Returns:
        Path to the generated .zwo file
    """
    # Zwift scales every .zwo by its own FTP and ignores <ftpOverride>, so none is
    # written. Watt targets become fractions of `ftp`, which is kept equal to
    # Zwift's FTP (inferred from rides; see src/utils/zwift_ftp.py).
    workout_date_obj = datetime.strptime(workout_date, "%Y-%m-%d")
    formatted_date = workout_date_obj.strftime('%m/%d')
    clean_name = ''.join(c if c.isalnum() or c in ' -_' else '_' for c in workout_name).replace(' ', '_')
    filename = f"{workout_date_obj:%Y_%m_%d}_{clean_name}.zwo"

    week_folder = f"Week_{week_number if week_number is not None else workout_date_obj.isocalendar()[1]}"
    weekly_output_dir = os.path.join(output_dir or os.getcwd(), week_folder)
    # Note: on Windows bind mounts (Beelink) the parent shareable/zwift_workouts
    # is read-only for new subdirectory creation.  Pre-create the Week_NN folder
    # on the Windows host first if this raises PermissionError.
    try:
        os.makedirs(weekly_output_dir, exist_ok=True)
    except PermissionError:
        raise PermissionError(
            f"Cannot create Zwift week directory '{weekly_output_dir}'. "
            f"On Beelink, pre-create it with: "
            f"New-Item -Path '<fitness_tracker folder>/shareable/zwift_workouts/{week_folder}' -Force; "
            f"icacls '<fitness_tracker folder>/shareable/zwift_workouts/{week_folder}' /grant Everyone:F"
        )
    output_path = os.path.join(weekly_output_dir, filename)

    if not description:
        description = f"{workout_name} - {formatted_date}\n"
        for interval in intervals:
            duration = interval.get('duration', 0)
            power_target = interval.get('powerTarget', {})
            cadence = interval.get('cadenceTarget', {})
            description += f"\n{interval.get('name', '')}: {duration//60}min"
            if power_target:
                description += f" @ {format_power_target(power_target, ftp)}"
            if cadence and cadence.get('min') and cadence.get('max'):
                description += f" ({cadence['min']}-{cadence['max']} RPM)"

    xml_content = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<workout_file>',
        '  <author/>',
        f'  <name>{escape(f"{formatted_date} {workout_name}")}</name>',
        f'  <description>{escape(description)}</description>',
        '  <sportType>bike</sportType>',
        '  <durationType>time</durationType>',
        '  <tags/>',
        '  <workout>',
    ]

    elapsed = 0
    for interval in intervals:
        duration = interval.get('duration', 0)
        events = [(t - elapsed, text) for t, text in messages or [] if elapsed <= t < elapsed + duration]
        _, xml_element = convert_interval_to_zwift(interval, ftp, events)
        xml_content.append(f'    {xml_element}')
        elapsed += duration

    xml_content += ['  </workout>', '</workout_file>']
    with open(output_path, 'w') as f:
        f.write('\n'.join(xml_content))
    print(f"Generated Zwift workout file at: {output_path}")
    return output_path


def convert_interval_to_zwift(interval: Dict[str, Any], ftp: int,
                              text_events: Optional[List[Tuple[int, str]]] = None) -> Tuple[str, str]:
    """
    Convert an interval dictionary to Zwift XML format.

    Args:
        interval: Dictionary containing interval data
        ftp: FTP value in watts for power calculations
        text_events: (seconds into the interval, message) pairs to embed

    Returns:
        Tuple of (interval_name, xml_element)
    """
    duration = interval.get('duration', 0)
    power_target = interval.get('powerTarget', {})
    cadence_target = interval.get('cadenceTarget', {})

    if isinstance(power_target, dict) and 'start' in power_target and 'end' in power_target:
        start = calculate_power(power_target['start'], ftp)
        end = calculate_power(power_target['end'], ftp)
        xml_element = f'<Ramp Duration="{duration}" PowerLow="{start}" PowerHigh="{end}" pace="0"'
    elif isinstance(power_target, dict) and 'min' in power_target and 'max' in power_target:
        low = float(power_target.get('min', 125))
        high = float(power_target.get('max', 125))
        # Zwift only accepts power as a fraction of FTP, never watts.
        scale = ftp if power_target.get('unit', 'percent_ftp') == 'watts' else 100.0
        if low == high:
            xml_element = f'<SteadyState Duration="{duration}" Power="{low / scale}" pace="0"'
        else:
            xml_element = f'<Ramp Duration="{duration}" PowerLow="{low / scale}" PowerHigh="{high / scale}" pace="0"'
    else:
        xml_element = f'<SteadyState Duration="{duration}" Power="{calculate_power(power_target, ftp)}" pace="0"'

    if cadence_target:
        cadence_min = cadence_target.get('min')
        cadence_max = cadence_target.get('max')
        if cadence_min and cadence_max:
            xml_element += f' Cadence="{cadence_min}-{cadence_max}"'

    if not text_events:
        return interval.get('name', ''), xml_element + '/>'

    closing = 'Ramp' if xml_element.startswith('<Ramp') else 'SteadyState'
    xml_element += '>'
    for offset, message in text_events:
        xml_element += f'\n      <textevent timeoffset="{offset}" message={quoteattr(message)}/>'
    return interval.get('name', ''), f'{xml_element}\n    </{closing}>'


def generate_zwift_workouts_from_db(db_connection, start_date: str, end_date: str,
                                    ftp: int = DEFAULT_FTP, output_dir: Optional[str] = None,
                                    week_number: Optional[int] = None) -> List[str]:
    """
    Generate Zwift workouts for all cycling workouts in the specified date range from the database.

    Args:
        db_connection: Database connection object with get_proposed_workouts_for_week method
        start_date: Start date in YYYY-MM-DD format
        end_date: End date in YYYY-MM-DD format
        ftp: FTP value in watts to use for calculations
        output_dir: Directory to save .zwo files
        week_number: Optional week number for folder naming

    Returns:
        List of paths to generated .zwo files
    """
    generated_files = []
    try:
        data = db_connection.get_proposed_workouts_for_week(start_date, end_date)
        if week_number is None:
            week_number = (data.get('weekly_plan') or {}).get('weekNumber')

        for workout in data.get('daily_workouts', []):
            if workout.get('type', '').lower() != 'bike':
                continue
            name = workout.get('name')
            try:
                intervals = json.loads(workout.get('intervals') or "[]")
                if not intervals:
                    print(f"WARNING: No intervals found for workout '{name}' on {workout.get('date')}")
                    continue
                generated_files.append(generate_zwift_workout(
                    workout_date=workout.get('date'), workout_name=name, intervals=intervals, ftp=ftp,
                    output_dir=output_dir, week_number=week_number, messages=ride_messages(workout)))
            except Exception as e:
                print(f"Error generating Zwift workout for '{name}': {e}")
                import traceback
                traceback.print_exc()
    except Exception as e:
        print(f"Error processing workouts from database: {e}")
        import traceback
        traceback.print_exc()
    return generated_files


def format_power_target(power_target: Dict[str, Any], ftp: int) -> str:
    """Format power target for description"""
    if isinstance(power_target, dict):
        if 'start' in power_target and 'end' in power_target:
            start_power = calculate_power(power_target['start'], ftp)
            end_power = calculate_power(power_target['end'], ftp)
            return f"{start_power*100:.0f}-{end_power*100:.0f}% FTP"
        elif 'min' in power_target and 'max' in power_target:
            min_power = power_target.get('min', 0)
            max_power = power_target.get('max', 0)
            if power_target.get('unit', 'percent_ftp') == 'watts' and min_power and max_power:
                if min_power == max_power:
                    return f"{min_power}W ({min_power/ftp*100:.0f}% FTP)"
                return f"{min_power}-{max_power}W ({min_power/ftp*100:.0f}-{max_power/ftp*100:.0f}% FTP)"
            return f"{min_power}-{max_power}% FTP"
        elif 'type' in power_target:
            return f"{calculate_power(power_target, ftp)*100:.0f}% FTP"
        elif 'value' in power_target:
            return f"{power_target['value']} watts"
    return "Unknown power target"

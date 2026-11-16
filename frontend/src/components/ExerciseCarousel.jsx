import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { API_BASE_URL, gymAPI } from "../api/client";
import { exerciseLookupUrl } from "../lib/workouts";
import "./ExerciseCarousel.css";

/**
 * Photos of the movement from the open Free Exercise DB (the closest match to the name, so the caption says which),
 * swipeable, with the written steps one tap away and the Google link kept as a fallback. It fills the height it is
 * given, so on a small phone the photo shrinks rather than pushing the controls off the screen.
 */
export default function ExerciseCarousel({ name }) {
  const { data } = useQuery({
    queryKey: ["exercise-match", name],
    queryFn: async () => (await gymAPI.match(name)).data.match,
    staleTime: 24 * 60 * 60 * 1000,
    retry: false,
  });
  const track = useRef(null);
  const [page, setPage] = useState(0);
  const [steps, setSteps] = useState(false);
  const images = data?.images || [];
  const hasPhotos = images.length > 0;

  const go = (delta) => {
    const el = track.current;
    if (el) el.scrollBy({ left: delta * el.clientWidth, behavior: "smooth" });
  };

  return (
    <div className={`ex-carousel ${hasPhotos ? "has-photos" : ""}`}>
      {hasPhotos && (
        <div className="ex-stage">
          {steps ? (
            <ol className="ex-steps">{(data.steps || []).map((s, i) => <li key={i}>{s}</li>)}</ol>
          ) : (
            <>
              <div className="ex-track" ref={track} onScroll={(e) => setPage(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
                {images.map((path, i) => (
                  <img key={path} src={`${API_BASE_URL}/${path}`} alt={`${data.name}, photo ${i + 1} of ${images.length}`} loading="lazy" />
                ))}
              </div>
              {images.length > 1 && (
                <>
                  <button className="ex-arrow left" onClick={() => go(-1)} disabled={page === 0} aria-label="Previous photo"><ChevronLeft size={22} /></button>
                  <button className="ex-arrow right" onClick={() => go(1)} disabled={page >= images.length - 1} aria-label="Next photo"><ChevronRight size={22} /></button>
                  <span className="ex-dots" aria-hidden="true">{images.map((p, i) => <i key={p} className={i === page ? "on" : ""} />)}</span>
                </>
              )}
            </>
          )}
        </div>
      )}
      <div className="ex-meta">
        {hasPhotos && <span className="ex-caption">Closest match: <strong>{data.name}</strong></span>}
        {hasPhotos && data.steps?.length > 0 && (
          <button className="ex-toggle" onClick={() => setSteps(!steps)} aria-pressed={steps}>{steps ? "Photos" : "Steps"}</button>
        )}
        <a className="ex-link" href={exerciseLookupUrl(name)} target="_blank" rel="noopener noreferrer">
          {hasPhotos ? "More" : "Photos and videos"} <ExternalLink size={13} />
        </a>
      </div>
    </div>
  );
}

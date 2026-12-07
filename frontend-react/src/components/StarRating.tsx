export function StarRating({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (rating: number) => void;
}) {
  return (
    <div className="stars" role="group" aria-label="Bewertung">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={`star ${value !== null && n <= value ? 'filled' : ''}`}
          onClick={() => onChange(n)}
          aria-label={`${n} von 5 Sternen`}
        >
          ★
        </button>
      ))}
    </div>
  );
}

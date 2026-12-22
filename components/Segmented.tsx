"use client";

/** Radio group drawn as one row, so arrow keys work without extra code. */
export function Segmented<K extends string>({
  name,
  label,
  options,
  value,
  onChange,
}: {
  name: string;
  label: string;
  options: { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
}) {
  return (
    <fieldset className="segmented">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label key={o.key} className="segment">
          <input
            type="radio"
            name={name}
            value={o.key}
            checked={o.key === value}
            onChange={() => onChange(o.key)}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}

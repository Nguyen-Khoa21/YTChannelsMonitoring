"use client";

import { useMemo, useState } from "react";
import { METRICS, signed, type Metric } from "@/lib/format";
import { gains, RANGES, type RangeKey } from "@/lib/gains";
import type { ChannelStats } from "@/lib/types";
import { ChannelBars } from "./ChannelBars";
import { ColumnChart } from "./ColumnChart";
import { Segmented } from "./Segmented";
import { buildSeries } from "./series";

const cell = (v: number | null) => (v === null ? "No reading" : v === 0 ? "0" : signed(v));

export function Trend({
  channels,
  today,
  range,
  metric,
  onMetric,
}: {
  channels: ChannelStats[];
  today: string;
  range: RangeKey;
  metric: Metric;
  onMetric: (m: Metric) => void;
}) {
  const [asTable, setAsTable] = useState(false);
  const { bins, binDays } = useMemo(
    () => buildSeries(channels, metric, today, range),
    [channels, metric, today, range],
  );
  const oneDay = range === "today" || range === "yesterday";
  const names = channels.map((c) => c.title);
  const label = METRICS.find((m) => m.key === metric)!.label;
  const unit = binDays === 1 ? "day" : binDays === 7 ? "week" : "4 weeks";
  const title = `${label} gained per ${unit}`;
  const known = bins.filter((b) => b.total !== null);
  const flat = known.every((b) => b.total === 0);

  return (
    <section className="panel trend" aria-labelledby="trend-title">
      <div className="section-head">
        <div>
          <h2 id="trend-title">{title}</h2>
          <p className="note">
            {oneDay ? "All channels together, with the week before for context" : "All channels together"}
          </p>
        </div>
        <Segmented
          name="metric"
          label="Number to chart"
          options={METRICS.map((m) => ({ key: m.key, label: m.key === "subs" ? "Subs" : m.label }))}
          value={metric}
          onChange={onMetric}
        />
      </div>

      {asTable ? (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={`${title}, table`}>
          <table>
            <thead>
              <tr>
                <th scope="col">{binDays === 1 ? "Day" : "Dates"}</th>
                <th scope="col">Total</th>
                {channels.length > 1 && channels.map((c) => <th scope="col" key={c.id}>{c.title}</th>)}
              </tr>
            </thead>
            <tbody>
              {[...bins].reverse().map((b) => (
                <tr key={b.key}>
                  <th scope="row">{b.title}</th>
                  <td>{cell(b.total)}</td>
                  {channels.length > 1 && b.parts.map((v, i) => <td key={channels[i].id}>{cell(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={channels.length > 1 ? "trend-grid" : undefined}>
          <div>
            <ColumnChart bins={bins} names={names} label={title} highlightLast={oneDay} />
            {flat && (
              <p className="note">
                {known.length
                  ? "No change in this period yet. Each new day adds a column."
                  : `There are no ${label.toLowerCase()} readings for this period yet.`}
              </p>
            )}
          </div>
          {channels.length > 1 && (
            <div className="by-channel">
              <h3>By channel, {RANGES.find((r) => r.key === range)!.label.toLowerCase()}</h3>
              <ChannelBars
                rows={channels.map((c) => ({
                  id: c.id,
                  name: c.title,
                  value: gains(c.counts, c.history, today, range)[metric],
                }))}
              />
            </div>
          )}
        </div>
      )}
      <button type="button" className="text-button" onClick={() => setAsTable((v) => !v)}>
        {asTable ? "Show chart" : "Show table"}
      </button>
    </section>
  );
}

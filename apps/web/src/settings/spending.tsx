import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, read } from "../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { Select } from "../ui/select.tsx";
import { providerName } from "./key-link.tsx";

const SPANS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "366", label: "Last 12 months" },
] as const;
type Span = (typeof SPANS)[number]["value"];

export const useUsage = (days: Span = "30") =>
  useQuery({
    queryKey: ["usage", days],
    queryFn: () => read(api.usage.$get({ query: { days } })),
  });

const money = (usd: number) =>
  usd === 0 ? "$0" : usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`;
const count = (calls: number) => (calls === 1 ? "1 call" : `${calls} calls`);

/** What making things with AI has cost. */
export function Spending() {
  const [days, setDays] = useState<Span>("30");
  const { data, error, refetch } = useUsage(days);
  return (
    // `relative` keeps what only screen readers see inside the part of the page that scrolls.
    <section className="relative grid gap-4">
      <div className="flex items-start gap-x-4 gap-y-3 max-md:flex-col">
        <div className="grid flex-1 gap-1">
          <h2 className="font-semibold">Spending</h2>
          <p className="text-pretty text-text-2">
            What AI models cost, by the prices of the companies that run them. Your bill from them
            is what counts.
          </p>
        </div>
        <Select label="Time" className="w-40" value={days} onChange={setDays} options={SPANS} />
      </div>
      {data ? (
        <Report {...data} />
      ) : error ? (
        <EmptyState
          title="Your spending did not load"
          hint={error.message}
          action={<Button onClick={() => refetch()}>Try again</Button>}
        />
      ) : (
        <p role="status" className="text-text-2">
          Loading your spending
        </p>
      )}
    </section>
  );
}

interface Sum {
  usd: number;
  calls: number;
  unpricedCalls: number;
}
/** What the listed rows leave out: the server lists only the dearest projects. */
export function rest(total: Sum, rows: Sum[]): Sum {
  const left = (what: keyof Sum) => rows.reduce((sum, row) => sum - row[what], total[what]);
  return {
    usd: Math.max(0, left("usd")),
    calls: left("calls"),
    unpricedCalls: left("unpricedCalls"),
  };
}

type Usage = NonNullable<ReturnType<typeof useUsage>["data"]>;

function Report({ total, byProvider, byProject }: Usage) {
  if (!total.calls)
    return (
      <EmptyState
        title="Nothing was spent in this time"
        hint="Choose a longer time, or make something with AI in a project."
      />
    );
  const others = rest(total, byProject);
  return (
    <>
      <div className="grid gap-1">
        <p className="font-semibold text-xl tabular-nums">{money(total.usd)}</p>
        <p className="text-text-2">
          {money(total.ownKeysUsd)} on your own keys, {money(total.serverKeysUsd)} on this server's.
        </p>
        {total.setAsideUsd > 0 && (
          <p className="text-text-2">
            Up to {money(total.setAsideUsd)} more for calls that are still running.
          </p>
        )}
        {total.unknownCalls > 0 && (
          <p className="text-text-2">
            The price of {count(total.unknownCalls)} is not known.{" "}
            {total.unknownCalls === 1 ? "It is" : "They are"} counted as {money(total.unknownUsd)}.
          </p>
        )}
        {total.unpricedCalls > 0 && (
          <p className="text-text-2">
            The price of {count(total.unpricedCalls)} to your own service is not known, and not
            counted here.
          </p>
        )}
      </div>
      <Table
        title="By company"
        rows={byProvider.map((p) => ({ ...p, key: p.provider, name: providerName(p.provider) }))}
      />
      <Table
        title="By project"
        rows={[
          ...byProject.map((p) => ({
            ...p,
            key: p.projectId ?? "none",
            name: p.name ?? (p.projectId ? "A deleted project" : "Outside a project"),
          })),
          ...(others.calls ? [{ ...others, key: "others", name: "Other projects" }] : []),
        ]}
      />
    </>
  );
}

interface Line extends Sum {
  key: string;
  name: string;
}

const Table = ({ title, rows }: { title: string; rows: Line[] }) => (
  <table className="w-full table-fixed">
    <caption className="mb-1 text-left font-medium">{title}</caption>
    <thead className="sr-only">
      <tr>
        <th scope="col">Name</th>
        <th scope="col">Calls</th>
        <th scope="col">Cost</th>
      </tr>
    </thead>
    <tbody className="divide-y divide-line border-line border-y">
      {rows.map(({ key, name, usd, calls, unpricedCalls }) => (
        <tr key={key}>
          <th scope="row" className="truncate py-2 text-left font-normal">
            {name}
          </th>
          <td className="w-24 text-right text-text-2 tabular-nums">{count(calls)}</td>
          <td className="w-28 text-right tabular-nums">
            {unpricedCalls === calls ? "not known" : money(usd)}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

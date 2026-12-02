// ---- Polar exercise → RunCalendar day ----
export type PolarExercise = {
  id: string;
  start_time?: string;
  duration?: string;
  distance?: number;
  heart_rate?: { average?: number; maximum?: number };
  sport?: string;
  detailed_sport_info?: string;
};

export function isoDurationToSeconds(d?: string): number {
  if (!d) return 0;
  const m = d.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/);
  if (!m) return 0;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + (+(m[4] ?? 0));
}

export function paceText(secPerKm: number): string {
  const r = Math.round(secPerKm);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
}

export function kindOf(e: PolarExercise): "run" | "strength" | "cross" {
  const s = `${e.detailed_sport_info ?? ""} ${e.sport ?? ""}`.toUpperCase();
  if (s.includes("RUNNING") || s.includes("JOGGING") || s.includes("ORIENTEERING")) return "run";
  if (s.includes("STRENGTH") || s.includes("CORE") || s.includes("CIRCUIT") || s.includes("GYM") || s.includes("CROSSFIT")) return "strength";
  return "cross";
}

const RUN_TYPES = new Set(["Easy", "Tempo", "Intervals", "Long", "Race"]);

// Merge new Polar exercises into what the user already has for that day.
// Never overwrites a day the user logged by hand. Returns null when nothing changes.
// deno-lint-ignore no-explicit-any
export function mergeDay(existing: any, exercises: PolarExercise[]): any | null {
  const prev = existing ?? {};
  const already: string[] = Array.isArray(prev.polarIds) ? prev.polarIds : [];
  const fresh = exercises.filter((e) => e.id && !already.includes(e.id));
  if (!fresh.length) return null;
  const manuallyLogged = !already.length && (Number(prev.actualDistance) > 0 || Number(prev.duration) > 0);
  if (manuallyLogged) return null;

  const runs = fresh.filter((e) => kindOf(e) === "run");
  const others = fresh.filter((e) => kindOf(e) !== "run");
  const out = { ...prev };
  const ids = [...already, ...fresh.map((e) => e.id)];

  const prevIsPolarRun = already.length > 0 && Number(prev.actualDistance) > 0;
  if (runs.length || prevIsPolarRun) {
    let km = prevIsPolarRun ? Number(prev.actualDistance) : 0;
    let sec = prevIsPolarRun ? Number(prev.duration || 0) * 60 : 0;
    let hrW = prevIsPolarRun && prev.avgHR ? prev.avgHR * sec : 0;
    let hrT = prevIsPolarRun && prev.avgHR ? sec : 0;
    for (const e of runs) {
      const s = isoDurationToSeconds(e.duration);
      km += (Number(e.distance) || 0) / 1000;
      sec += s;
      if (e.heart_rate?.average && s) { hrW += e.heart_rate.average * s; hrT += s; }
    }
    out.type = RUN_TYPES.has(prev.type) ? prev.type : "Easy";
    out.actualDistance = Math.round(km * 100) / 100;
    out.duration = sec ? Math.round(sec / 60 * 10) / 10 : null;
    out.actualPace = km > 0 && sec > 0 ? paceText(sec / km) : null;
    out.avgHR = hrT ? Math.round(hrW / hrT) : (prev.avgHR ?? null);
    if (others.length) {
      const extra = others.map((e) => `${(e.detailed_sport_info || e.sport || "Workout").toLowerCase().replace(/_/g, " ")} ${Math.round(isoDurationToSeconds(e.duration) / 60)} min`).join(", ");
      out.notes = [prev.notes, `⌚ Polar also: ${extra}`].filter(Boolean).join("\n");
    }
  } else {
    // Only non-running workouts on this day
    let sec = Number(prev.duration || 0) * 60;
    let hrW = 0, hrT = 0;
    for (const e of others) {
      const s = isoDurationToSeconds(e.duration);
      sec += s;
      if (e.heart_rate?.average && s) { hrW += e.heart_rate.average * s; hrT += s; }
    }
    out.type = others.some((e) => kindOf(e) === "strength") ? "Strength" : "Cross";
    out.duration = Math.round(sec / 60 * 10) / 10;
    out.avgHR = hrT ? Math.round(hrW / hrT) : (prev.avgHR ?? null);
    out.plannedDistance = null;
    out.plannedPace = null;
    const label = others.map((e) => (e.detailed_sport_info || e.sport || "").toLowerCase().replace(/_/g, " ")).filter(Boolean).join(", ");
    if (label && !(prev.notes || "").includes(label)) out.notes = [prev.notes, `⌚ ${label}`].filter(Boolean).join("\n");
  }
  out.source = "polar";
  out.polarIds = ids;
  return out;
}

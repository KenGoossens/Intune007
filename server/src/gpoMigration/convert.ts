/**
 * GPO → Settings Catalog conversion.
 *
 * Pure functions, no I/O: the inputs are Group Policy analytics mappings
 * (Microsoft's own GPO→MDM mapping) and the Settings Catalog definitions they
 * point at. Every rule here exists because the live Graph API proved it
 * necessary; each one errs towards "ask the admin" rather than guessing,
 * because a wrong value applied to a fleet is worse than a setting left for
 * review.
 */

// ─── Inputs ──────────────────────────────────────────────────────────

/** One row of `groupPolicySettingMappings` (Graph beta). */
export interface GpoSettingMapping {
  id: string;
  parentId?: string | null;
  childIdList?: string[] | null;
  settingName: string;
  settingValue?: string | null;
  settingValueType?: string | null;
  settingDisplayValue?: string | null;
  settingCategory?: string | null;
  settingScope?: string | null;
  settingType?: string | null;
  mdmSupportedState?: string | null;
  mdmSettingUri?: string | null;
  mdmMinimumOSVersion?: number | string | null;
  intuneSettingDefinitionId?: string | null;
}

export interface SettingOption {
  itemId: string;
  displayName?: string | null;
  optionValue?: { value?: unknown } | null;
  dependedOnBy?: { dependedOnBy: string }[] | null;
  dependentOn?: { dependentOn: string; parentSettingId: string }[] | null;
}

/** A Settings Catalog definition (`configurationSettings/{id}`), trimmed to what we use. */
export interface SettingDefinition {
  id: string;
  "@odata.type": string;
  displayName?: string | null;
  options?: SettingOption[] | null;
  valueDefinition?: { "@odata.type"?: string; minimumValue?: number; maximumValue?: number } | null;
  childIds?: string[] | null;
  rootDefinitionId?: string | null;
}

export interface GpoInput {
  reportId: string;
  gpoName: string;
  mappings: GpoSettingMapping[];
}

/** What the admin decided for one plan item. */
export interface Decision {
  /** false leaves the setting out. */
  include?: boolean;
  /** For "choose" items: the Settings Catalog option itemId to use. */
  option?: string;
}

// ─── Outputs ─────────────────────────────────────────────────────────

/**
 * ready       — converts exactly; included unless the admin excludes it.
 * choose      — Intune needs one explicit choice from the admin (a suggestion may be offered).
 * conflict    — another GPO sets the same Intune setting to a different value.
 * blocked     — can't be represented exactly in Settings Catalog; left out, with the reason.
 * unsupported — Group Policy analytics says Intune has no equivalent (or it's deprecated).
 */
export type PlanStatus = "ready" | "choose" | "conflict" | "blocked" | "unsupported";

export interface PlanOption { itemId: string; label: string }

export interface PlanItem {
  /** Stable across re-plans: report + mapping id. Decisions are keyed by this. */
  key: string;
  reportId: string;
  gpoName: string;
  settingName: string;
  gpoValue: string;
  category: string | null;
  scope: string | null;
  minimumOs: string | null;
  status: PlanStatus;
  reason: string | null;
  definitionId: string | null;
  intuneName: string | null;
  intuneValue: string | null;
  options: PlanOption[] | null;
  suggestion: string | null;
  /** The option the admin picked for a former "choose" item. */
  chosenOption: string | null;
  included: boolean;
  conflictsWith: string[];
}

export interface PlanSummary {
  total: number;
  ready: number;
  choose: number;
  conflict: number;
  blocked: number;
  unsupported: number;
  /** Items that will be written to the policy. */
  included: number;
}

export interface MigrationPlan {
  items: PlanItem[];
  summary: PlanSummary;
  /** `settings` array for POST /deviceManagement/configurationPolicies. */
  settings: Record<string, unknown>[];
}

// ─── Definition ids ──────────────────────────────────────────────────

/**
 * Settings Catalog id for a mapping. Microsoft's own id wins; the OMA-URI
 * derivation is only a fallback (it's wrong for some CSPs, e.g. Firewall ids
 * drop the "device_" prefix), and the caller must confirm the id exists.
 */
export function definitionIdFor(m: GpoSettingMapping): string | null {
  if (m.intuneSettingDefinitionId) return m.intuneSettingDefinitionId;
  if (!m.mdmSettingUri) return null;
  return m.mdmSettingUri.replace(/^\.\//, "").toLowerCase().replace(/\//g, "_");
}

/**
 * Settings that exist in MDM but don't belong in a Settings Catalog policy.
 * Microsoft's own GPO migration refuses firewall rules and AppLocker; each
 * firewall rule maps to the same templated per-rule settings, so treating them
 * as ordinary settings produces false conflicts between rules.
 */
export function belongsElsewhere(m: GpoSettingMapping): string | null {
  const id = definitionIdFor(m) ?? "";
  if (/^FirewallRules\//i.test(m.settingName) || id.includes("_firewallrules_")) {
    return "Firewall rules can't move to Settings Catalog. Recreate them under Endpoint security > Firewall (rules)";
  }
  if (/\/AppLocker\//i.test(m.mdmSettingUri ?? "") || id.includes("_applocker_")) {
    return "AppLocker can't move to Settings Catalog. Use Endpoint security (App Control for Business) instead";
  }
  return null;
}

/** Every definition id a set of GPOs needs, children included. */
export function definitionIdsNeeded(inputs: GpoInput[]): string[] {
  const ids = new Set<string>();
  for (const g of inputs) {
    for (const m of g.mappings) {
      if (m.mdmSupportedState !== "supported" || belongsElsewhere(m)) continue;
      const id = definitionIdFor(m);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

// ─── Value helpers ───────────────────────────────────────────────────

const T = "#microsoft.graph.deviceManagementConfiguration";

class NeedsChoice extends Error {
  constructor(message: string, readonly options: PlanOption[], readonly suggestion: string | null, readonly forDefinition: string) {
    super(message);
  }
}
class Blocked extends Error {}

const unquote = (v: string) => (/^".*"$/s.test(v) ? v.slice(1, -1) : v);
const isOnOffWord = (v: string) => /^(enabled|disabled|true|false)$/i.test(v);
const isTruthy = (v: string) => /^(enabled|true|1)$/i.test(v);
const optLabel = (o: SettingOption) => String(o.displayName ?? o.itemId);
const optValue = (o: SettingOption) => String(o.optionValue?.value ?? "");
const optionsOf = (d: SettingDefinition): PlanOption[] =>
  (d.options ?? []).map((o) => ({ itemId: o.itemId, label: optLabel(o) }));
const kindOf = (d: SettingDefinition) => d["@odata.type"].replace(T, "");

/** Options form a plain on/off pair: {0,1} or {false,true}. */
function onOffPair(d: SettingDefinition): { on: SettingOption; off: SettingOption } | null {
  const opts = d.options ?? [];
  if (opts.length !== 2) return null;
  const v = (o: SettingOption) => optValue(o).toLowerCase();
  const on = opts.find((o) => v(o) === "1" || v(o) === "true");
  const off = opts.find((o) => v(o) === "0" || v(o) === "false");
  return on && off ? { on, off } : null;
}

/** "Turn off…", "Do not…", "DisableNotifications" read as negative; most else as positive. */
const NEGATIVE_LEAD = /^(turn off|switch off|disable|disallow|do not|don t|dont|prevent|prohibit|block|deny|hide|remove|restrict|no)\b/;
function isNegativelyWorded(name: string | null | undefined): boolean {
  const last = String(name ?? "").split("/").pop() ?? "";
  const words = last
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .toLowerCase();
  return NEGATIVE_LEAD.test(words);
}

/** Options are literally Enabled/Disabled: the ADMX policy itself, so GPO meaning carries over. */
function isEnabledDisabledPair(d: SettingDefinition): boolean {
  const labels = (d.options ?? []).map((o) => optLabel(o).trim().toLowerCase()).sort();
  return labels.length === 2 && labels[0] === "disabled" && labels[1] === "enabled";
}

/**
 * Group Policy analytics keeps the GPO's own meaning ("Enabled") even when the
 * Intune setting is worded the other way round ("Turn off consumer
 * experiences" → "Allow Windows Consumer Features"). Mapping Enabled→on there
 * would invert the policy, so opposite wording always needs the admin.
 */
function checkPolarity(d: SettingDefinition, gpoName: string, raw: string, picked: SettingOption) {
  const v = unquote(raw);
  if (!isOnOffWord(v) || isEnabledDisabledPair(d)) return;
  if (isNegativelyWorded(gpoName) === isNegativelyWorded(d.displayName)) return;
  const pair = onOffPair(d)!;
  const inverted = picked === pair.on ? pair.off : pair.on;
  throw new NeedsChoice(
    `The GPO setting is worded the opposite way to Intune's "${d.displayName ?? d.id}", so "${v}" may mean "${optLabel(inverted)}". Confirm the Intune option`,
    optionsOf(d), inverted.itemId, d.id
  );
}

/**
 * The option a GPO value selects, or null when there's no exact match.
 * Enabled/Disabled only become on/off when the setting really is on/off:
 * "Enabled"→1 would otherwise land on an unrelated option (seen live with
 * Kernel DMA Protection, where 1 means "Only after log in").
 */
function exactOption(d: SettingDefinition, raw: string): SettingOption | null {
  const v = unquote(raw);
  if (isOnOffWord(v)) {
    const pair = onOffPair(d);
    return pair ? (isTruthy(v) ? pair.on : pair.off) : null;
  }
  const opts = d.options ?? [];
  let hit = opts.filter((o) => optValue(o) === v);
  if (hit.length === 1) return hit[0];
  hit = opts.filter((o) => optLabel(o).toLowerCase() === v.toLowerCase());
  return hit.length === 1 ? hit[0] : null;
}

/**
 * GPO dropdowns store a short label ("Block all") where Intune has a longer
 * one ("Block all (Most restrictive)"). A unique prefix match is a good
 * suggestion, never an automatic answer.
 */
function suggestOption(d: SettingDefinition, raw: string): string | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const v = norm(unquote(raw));
  if (v.length < 3) return null;
  const hits = (d.options ?? []).filter((o) => norm(optLabel(o)).startsWith(v));
  return hits.length === 1 ? hits[0].itemId : null;
}

function simpleValue(d: SettingDefinition, raw: string): Record<string, unknown> {
  const vd = d.valueDefinition ?? {};
  const v = unquote(raw);
  if (vd["@odata.type"]?.endsWith("IntegerSettingValueDefinition")) {
    const n = Number(v);
    if (!Number.isInteger(n)) throw new Blocked(`"${v}" isn't a whole number, which this Intune setting requires`);
    if (vd.minimumValue !== undefined && n < vd.minimumValue) throw new Blocked(`${n} is below Intune's minimum of ${vd.minimumValue}`);
    if (vd.maximumValue !== undefined && n > vd.maximumValue) throw new Blocked(`${n} is above Intune's maximum of ${vd.maximumValue}`);
    return { "@odata.type": `${T}IntegerSettingValue`, value: n };
  }
  return { "@odata.type": `${T}StringSettingValue`, value: v };
}

function choiceInstance(d: SettingDefinition, itemId: string, children: Record<string, unknown>[] = []) {
  return {
    "@odata.type": `${T}ChoiceSettingInstance`,
    settingDefinitionId: d.id,
    choiceSettingValue: { "@odata.type": `${T}ChoiceSettingValue`, value: itemId, children },
  };
}

// ─── Converting one GPO setting ─────────────────────────────────────

interface Ctx {
  defs: Map<string, SettingDefinition>;
  byId: Map<string, GpoSettingMapping>;
  decision: Decision | undefined;
}

/** Build the Settings Catalog instance for a top-level GPO setting (children included). */
function instanceFor(m: GpoSettingMapping, ctx: Ctx, depth = 0): Record<string, unknown> {
  const id = definitionIdFor(m);
  const d = id ? ctx.defs.get(id) : undefined;
  if (!d) throw new Blocked("No matching Settings Catalog setting was found in Intune");
  const raw = String(m.settingValue ?? "");
  const kids = (m.childIdList ?? []).map((c) => ctx.byId.get(c)).filter((k): k is GpoSettingMapping => !!k);
  const chosen = depth === 0 ? ctx.decision?.option : undefined;

  switch (kindOf(d)) {
    case "ChoiceSettingDefinition": {
      const opts = d.options ?? [];
      // Folded ADMX: the GPO says "Enabled" and one child holds the real
      // choice, while Intune has a single dropdown. The child picks it.
      const folded = isTruthy(unquote(raw)) && !onOffPair(d) && kids.length === 1 &&
        !opts.some((o) => (o.dependedOnBy ?? []).length);
      if (folded) {
        const childRaw = String(kids[0].settingValue ?? "");
        const picked = chosen ? opts.find((o) => o.itemId === chosen) : exactOption(d, childRaw);
        if (!picked) {
          throw new NeedsChoice(`The GPO value "${childRaw}" doesn't exactly match an Intune option`, optionsOf(d), suggestOption(d, childRaw), d.id);
        }
        return choiceInstance(d, picked.itemId);
      }

      if (kids.length > 1 && !opts.some((o) => (o.dependedOnBy ?? []).length)) {
        throw new Blocked(`This GPO setting has ${kids.length} sub-options that Intune splits differently; configure it in Intune by hand`);
      }

      const picked = chosen ? opts.find((o) => o.itemId === chosen) : exactOption(d, raw);
      if (picked && !chosen) {
        try {
          checkPolarity(d, m.settingName, raw, picked);
        } catch (e) {
          // Only a top-level setting has a dropdown on the review screen; a
          // sub-option with opposite wording is left for the admin to set by hand.
          if (depth > 0 && e instanceof NeedsChoice) throw new Blocked(`Its sub-option "${m.settingName.split("/").pop()}" is worded the opposite way to Intune's; set it in Intune by hand`);
          throw e;
        }
      }
      if (!picked) {
        // A number that Intune only knows as on/off would lose the number.
        if (/^\d+$/.test(unquote(raw)) && onOffPair(d)) {
          throw new Blocked(`The GPO value ${unquote(raw)} has no place in Intune's on/off version of this setting; it would be lost`);
        }
        throw new NeedsChoice(`The GPO value "${raw}" doesn't exactly match an Intune option`, optionsOf(d), suggestOption(d, raw), d.id);
      }
      const allowed = new Set((picked.dependedOnBy ?? []).map((x) => x.dependedOnBy));
      const children = kids.map((k) => {
        const kidId = definitionIdFor(k);
        if (!kidId || !allowed.has(kidId)) {
          throw new Blocked(`Its sub-option "${k.settingName.split("/").pop()}" doesn't fit under Intune's "${optLabel(picked)}"`);
        }
        return instanceFor(k, ctx, depth + 1);
      });
      return choiceInstance(d, picked.itemId, children);
    }

    case "ChoiceSettingCollectionDefinition": {
      // Multi-select: a JSON list of values, or a number that's a sum of
      // power-of-two option values (firewall "IPsec exemptions" = 9 = 1 + 8).
      // Exact only when every part matches exactly one option.
      const opts = d.options ?? [];
      const v = unquote(raw);
      let wanted: string[];
      if (/^\d+$/.test(v)) {
        const n = Number(v);
        const values = opts.map((o) => Number(optValue(o)));
        const isBitmask = values.every((x) => Number.isInteger(x) && x > 0 && (x & (x - 1)) === 0);
        if (!isBitmask) {
          const one = opts.filter((o) => optValue(o) === v);
          if (one.length !== 1) throw new Blocked(`The GPO value ${v} doesn't match this multi-select setting's options`);
          wanted = [v];
        } else {
          wanted = values.filter((x) => (n & x) === x).map(String);
          if (values.filter((x) => (n & x) === x).reduce((s, x) => s + x, 0) !== n) {
            throw new Blocked(`The GPO value ${v} includes flags Intune doesn't offer for this setting`);
          }
        }
      } else {
        let list: unknown;
        try { list = JSON.parse(v); } catch { list = v.split(/[;,]/).map((s) => s.trim()).filter(Boolean); }
        if (!Array.isArray(list)) throw new Blocked("The GPO value isn't a list");
        wanted = list.map(String);
      }
      if (!wanted.length) throw new Blocked("The GPO selects nothing, and Intune doesn't accept an empty selection");
      const picked = wanted.map((w) => {
        const hit = opts.filter((o) => optValue(o) === w || optLabel(o).toLowerCase() === w.toLowerCase());
        if (hit.length !== 1) throw new Blocked(`"${w}" doesn't exactly match one of Intune's options`);
        return hit[0];
      });
      return {
        "@odata.type": `${T}ChoiceSettingCollectionInstance`,
        settingDefinitionId: d.id,
        choiceSettingCollectionValue: picked.map((o) => ({ "@odata.type": `${T}ChoiceSettingValue`, value: o.itemId, children: [] })),
      };
    }

    case "SimpleSettingDefinition":
      return { "@odata.type": `${T}SimpleSettingInstance`, settingDefinitionId: d.id, simpleSettingValue: simpleValue(d, raw) };

    case "SimpleSettingCollectionDefinition": {
      let list: unknown;
      try { list = JSON.parse(raw); } catch { throw new Blocked("The GPO value isn't a readable list"); }
      if (!Array.isArray(list)) throw new Blocked("The GPO value isn't a list");
      if (list.length === 0) throw new Blocked("The GPO grants this to no one, and Intune doesn't accept an empty list");
      return {
        "@odata.type": `${T}SimpleSettingCollectionInstance`,
        settingDefinitionId: d.id,
        simpleSettingCollectionValue: list.map((s) => simpleValue(d, String(s))),
      };
    }

    case "SettingGroupCollectionDefinition": {
      let pairs: unknown;
      try { pairs = JSON.parse(raw); } catch { throw new Blocked("The GPO value isn't a readable list"); }
      const [keyId, valueId] = d.childIds ?? [];
      if (!Array.isArray(pairs) || !keyId || !valueId || d.childIds?.length !== 2) {
        throw new Blocked("This list setting has a shape the migration can't convert exactly");
      }
      const str = (defId: string, value: unknown) => ({
        "@odata.type": `${T}SimpleSettingInstance`,
        settingDefinitionId: defId,
        simpleSettingValue: { "@odata.type": `${T}StringSettingValue`, value: String(value ?? "") },
      });
      return {
        "@odata.type": `${T}GroupSettingCollectionInstance`,
        settingDefinitionId: d.id,
        groupSettingCollectionValue: (pairs as { Name?: unknown; Data?: unknown }[]).map((p) => ({
          children: [str(keyId, p.Name), str(valueId, p.Data)],
        })),
      };
    }

    default:
      throw new Blocked(`Intune setting type ${kindOf(d)} isn't supported by the migration yet`);
  }
}

// ─── Readable values ─────────────────────────────────────────────────

/** One-line description of what an instance sets, for the review screen. */
export function describeInstance(inst: Record<string, unknown>, defs: Map<string, SettingDefinition>): string {
  const d = defs.get(String(inst.settingDefinitionId));
  const cv = inst.choiceSettingValue as { value: string; children?: Record<string, unknown>[] } | undefined;
  if (cv) {
    const label = d?.options?.find((o) => o.itemId === cv.value)?.displayName ?? cv.value;
    const kids = (cv.children ?? []).map((c) => describeInstance(c, defs));
    return kids.length ? `${label} (${kids.join("; ")})` : String(label);
  }
  const multi = inst.choiceSettingCollectionValue as { value: string }[] | undefined;
  if (multi) return multi.map((v) => d?.options?.find((o) => o.itemId === v.value)?.displayName ?? v.value).join(", ");
  const sv = inst.simpleSettingValue as { value: unknown } | undefined;
  if (sv) return String(sv.value);
  const col = inst.simpleSettingCollectionValue as { value: unknown }[] | undefined;
  if (col) return col.map((v) => String(v.value)).join(", ");
  const grp = inst.groupSettingCollectionValue as unknown[] | undefined;
  if (grp) return `${grp.length} ${grp.length === 1 ? "entry" : "entries"}`;
  return "";
}

// ─── The plan ────────────────────────────────────────────────────────

interface Built {
  item: PlanItem;
  mapping: GpoSettingMapping;
  ctx: Ctx;
  inst?: Record<string, unknown>;
  /** Intune nests this under another setting. */
  nestUnder?: { parentId: string; needs: string[] };
}

/**
 * Turn one or more imported GPOs into a migration plan: a status for every
 * GPO setting plus the Settings Catalog `settings` for everything included.
 */
export function buildPlan(
  inputs: GpoInput[],
  defList: SettingDefinition[],
  decisions: Record<string, Decision> = {}
): MigrationPlan {
  const defs = new Map(defList.map((d) => [d.id, d]));
  const built: Built[] = [];

  for (const g of inputs) {
    const byId = new Map(g.mappings.map((m) => [m.id, m]));
    for (const m of g.mappings) {
      if (m.parentId && byId.has(m.parentId)) continue; // converted inside its parent
      const key = `${g.reportId}:${m.id}`;
      const decision = decisions[key];
      const defId = definitionIdFor(m);
      const d = defId ? defs.get(defId) : undefined;
      const item: PlanItem = {
        key,
        reportId: g.reportId,
        gpoName: g.gpoName,
        settingName: m.settingName,
        gpoValue: gpoValueOf(m, byId),
        category: m.settingCategory ?? null,
        scope: m.settingScope ?? null,
        minimumOs: m.mdmMinimumOSVersion ? String(m.mdmMinimumOSVersion) : null,
        status: "ready",
        reason: null,
        definitionId: d?.id ?? null,
        intuneName: d?.displayName ?? null,
        intuneValue: null,
        options: null,
        suggestion: null,
        chosenOption: null,
        included: decision?.include !== false,
        conflictsWith: [],
      };
      const ctx: Ctx = { defs, byId, decision };
      const b: Built = { item, mapping: m, ctx };
      built.push(b);

      const elsewhere = belongsElsewhere(m);
      if (m.mdmSupportedState !== "supported" || elsewhere) {
        item.status = "unsupported";
        item.reason = elsewhere ?? (m.mdmSupportedState === "deprecated"
          ? "Deprecated: Microsoft no longer supports this setting for MDM"
          : "Intune has no equivalent for this setting");
        item.included = false;
        continue;
      }
      try {
        // Settings Intune only accepts nested under another one are placed in
        // a second pass, once every candidate parent exists.
        if (d && d.rootDefinitionId && d.rootDefinitionId !== d.id) {
          const deps = (d.options ?? []).flatMap((o) => o.dependentOn ?? []);
          b.nestUnder = { parentId: deps[0]?.parentSettingId ?? d.rootDefinitionId, needs: [...new Set(deps.map((x) => x.dependentOn))] };
        }
        try {
          b.inst = instanceFor(m, { ...ctx, decision: undefined });
        } catch (e) {
          // The admin's pick only ever answers a "needs a choice" question; it
          // can't override a setting that converts exactly on its own.
          const valid = e instanceof NeedsChoice && decision?.option &&
            e.options.some((o) => o.itemId === decision.option);
          if (!valid) throw e;
          b.inst = instanceFor(m, ctx);
          item.options = (e as NeedsChoice).options;
          item.suggestion = (e as NeedsChoice).suggestion;
          item.chosenOption = decision!.option!;
          item.reason = `${(e as NeedsChoice).message}; you chose this option`;
        }
        item.intuneValue = describeInstance(b.inst, defs);
      } catch (e) {
        applyFailure(item, e);
      }
    }
  }

  // Conflicts: the same Intune setting from more than one GPO. Identical
  // values are harmless (the first is kept); different values need a decision.
  const byDef = new Map<string, Built[]>();
  for (const b of built) {
    if (!b.inst || !b.item.included) continue;
    const k = String(b.inst.settingDefinitionId);
    byDef.set(k, [...(byDef.get(k) ?? []), b]);
  }
  for (const group of byDef.values()) {
    if (group.length < 2) continue;
    const distinct = new Set(group.map((b) => JSON.stringify(b.inst)));
    if (distinct.size === 1) {
      for (const dup of group.slice(1)) {
        dup.item.included = false;
        dup.item.reason = `Same value as "${group[0].item.gpoName}", which is kept`;
        dup.inst = undefined;
      }
      continue;
    }
    for (const b of group) {
      b.item.status = "conflict";
      b.item.reason = "Another GPO sets this Intune setting to a different value; keep one";
      b.item.conflictsWith = group.filter((o) => o !== b).map((o) => o.item.key);
    }
  }

  // Assemble: top-level settings first, then nest the rest under parents that
  // the migration itself sets. A parent the GPOs don't set is the admin's
  // call, never added silently.
  const settings: Record<string, unknown>[] = [];
  const isWritable = (b: Built) => !!b.inst && b.item.included && b.item.status === "ready";
  for (const b of built) {
    if (isWritable(b) && !b.nestUnder) settings.push({ "@odata.type": `${T}Setting`, settingInstance: b.inst });
  }
  for (const b of built) {
    if (!isWritable(b) || !b.nestUnder) continue;
    const { parentId, needs } = b.nestUnder;
    const parent = findInstance(settings, parentId);
    const parentName = defs.get(parentId)?.displayName ?? parentId;
    const needLabel = needs.map((n) => defs.get(parentId)?.options?.find((o) => o.itemId === n)?.displayName ?? n).join(" or ");
    const pv = (parent?.choiceSettingValue as { value: string; children: Record<string, unknown>[] } | undefined);
    if (!parent || !pv) {
      b.item.status = "blocked";
      b.item.reason = `Intune only accepts this under "${parentName}"${needLabel ? ` = ${needLabel}` : ""}, which the GPO doesn't set`;
      b.item.included = false;
      b.item.intuneValue = null; // nothing is written, so show no value
      continue;
    }
    if (needs.length && !needs.includes(pv.value)) {
      b.item.status = "blocked";
      b.item.reason = `Intune only accepts this when "${parentName}" is ${needLabel}, but the GPO sets it otherwise`;
      b.item.included = false;
      b.item.intuneValue = null;
      continue;
    }
    pv.children.push(b.inst!);
  }

  const items = built.map((b) => b.item);
  // Only ready items are written. Blocked, unsupported and undecided items are
  // never included; conflicts keep the admin's include flag so they can
  // resolve one by leaving the other out.
  for (const i of items) {
    if (i.status === "blocked" || i.status === "unsupported" || i.status === "choose") i.included = false;
  }
  const summary: PlanSummary = {
    total: items.length,
    ready: items.filter((i) => i.status === "ready").length,
    choose: items.filter((i) => i.status === "choose").length,
    conflict: items.filter((i) => i.status === "conflict").length,
    blocked: items.filter((i) => i.status === "blocked").length,
    unsupported: items.filter((i) => i.status === "unsupported").length,
    included: items.filter((i) => i.status === "ready" && i.included).length,
  };
  return { items, summary, settings };
}

function applyFailure(item: PlanItem, e: unknown) {
  if (e instanceof NeedsChoice) {
    item.status = "choose";
    item.reason = e.message;
    item.options = e.options;
    item.suggestion = e.suggestion;
  } else {
    item.status = "blocked";
    item.reason = e instanceof Error ? e.message : String(e);
  }
  item.included = false;
}

function findInstance(settings: Record<string, unknown>[], id: string): Record<string, unknown> | null {
  const walk = (i: Record<string, unknown>): Record<string, unknown> | null => {
    if (i.settingDefinitionId === id) return i;
    const cv = i.choiceSettingValue as { children?: Record<string, unknown>[] } | undefined;
    for (const c of cv?.children ?? []) {
      const f = walk(c);
      if (f) return f;
    }
    return null;
  };
  for (const s of settings) {
    const f = walk(s.settingInstance as Record<string, unknown>);
    if (f) return f;
  }
  return null;
}

/** "Enabled" plus the sub-options, the way an admin reads the GPO. */
function gpoValueOf(m: GpoSettingMapping, byId: Map<string, GpoSettingMapping>): string {
  const own = String(m.settingDisplayValue ?? m.settingValue ?? "");
  const kids = (m.childIdList ?? []).map((c) => byId.get(c)).filter((k): k is GpoSettingMapping => !!k);
  if (!kids.length) return own;
  const parts = kids.map((k) => `${k.settingName.split("/").pop()?.replace(/:$/, "")}: ${k.settingDisplayValue ?? k.settingValue ?? ""}`);
  return `${own} (${parts.join("; ")})`;
}

// ─── Verification ────────────────────────────────────────────────────

/** Every value an instance sets, as comparable lines (children included). */
export function flattenInstance(inst: Record<string, unknown>, out: string[] = [], prefix = ""): string[] {
  const id = String(inst.settingDefinitionId);
  const cv = inst.choiceSettingValue as { value: string; children?: Record<string, unknown>[] } | undefined;
  const sv = inst.simpleSettingValue as { value: unknown } | undefined;
  const col = inst.simpleSettingCollectionValue as { value: unknown }[] | undefined;
  const grp = inst.groupSettingCollectionValue as { children?: Record<string, unknown>[] }[] | undefined;
  const multi = inst.choiceSettingCollectionValue as { value: string }[] | undefined;
  if (multi) {
    out.push(`${prefix}${id} = ${JSON.stringify(multi.map((v) => v.value).sort())}`);
    return out;
  }
  if (cv) {
    out.push(`${prefix}${id} = ${cv.value}`);
    for (const c of cv.children ?? []) flattenInstance(c, out, `${prefix}${id} > `);
  } else if (sv) {
    out.push(`${prefix}${id} = ${JSON.stringify(sv.value)}`);
  } else if (col) {
    out.push(`${prefix}${id} = ${JSON.stringify(col.map((v) => v.value).sort())}`);
  } else if (grp) {
    grp.forEach((g, i) => (g.children ?? []).forEach((c) => flattenInstance(c, out, `${prefix}${id}[${i}] > `)));
  } else {
    out.push(`${prefix}${id} = ?`);
  }
  return out;
}

/** Compare what was sent with what Intune stored. */
export function compareSettings(
  sent: Record<string, unknown>[],
  stored: Record<string, unknown>[]
): { checked: number; missing: string[]; unexpected: string[] } {
  const lines = (list: Record<string, unknown>[]) =>
    list.flatMap((s) => flattenInstance(s.settingInstance as Record<string, unknown>)).sort();
  const a = lines(sent);
  const b = lines(stored);
  const inB = new Set(b);
  const inA = new Set(a);
  return { checked: a.length, missing: a.filter((l) => !inB.has(l)), unexpected: b.filter((l) => !inA.has(l)) };
}

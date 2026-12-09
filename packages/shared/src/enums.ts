// Shared enums (CLAUDE.md §5, §10, §11). The database and the apps use these values.
import { z } from "zod";

/** Where a record comes from. Each record in the UI shows it (CLAUDE.md §10). */
export const DATA_ORIGINS = ["live", "reference", "model", "synthetic"] as const;
export const dataOriginSchema = z.enum(DATA_ORIGINS);
export type DataOrigin = z.infer<typeof dataOriginSchema>;

/**
 * Evidence status of an event (CLAUDE.md §11). A syndicated copy or a social post never corroborates.
 */
export const EVIDENCE_STATUSES = ["confirmed", "corroborated", "unverified", "disputed"] as const;
export const evidenceStatusSchema = z.enum(EVIDENCE_STATUSES);
export type EvidenceStatus = z.infer<typeof evidenceStatusSchema>;

/**
 * Permit stages of a project, strongest first (troullos `risk/taxonomy.py` PERMIT_STAGES).
 * They stay separate from the legal stages below (CLAUDE.md §11).
 */
export const PERMIT_STAGES = [
  "annulled",
  "suspended",
  "appeal_filed",
  "appeal_rejected",
  "permit_granted",
  "public_inquiry",
] as const;
export const permitStageSchema = z.enum(PERMIT_STAGES);
export type PermitStage = z.infer<typeof permitStageSchema>;

export const PERMIT_STAGE_LABELS: Record<PermitStage, string> = {
  annulled: "Permit annulled",
  suspended: "Permit suspended / works halted",
  appeal_filed: "Appeal filed",
  appeal_rejected: "Appeal rejected",
  permit_granted: "Permit granted",
  public_inquiry: "Public inquiry / consultation",
};

/** Stages of a law or regulation. A draft is not a consultation; an adopted law is not yet in force. */
export const LEGAL_STAGES = ["draft_proposal", "consultation", "adopted", "in_force"] as const;
export const legalStageSchema = z.enum(LEGAL_STAGES);
export type LegalStage = z.infer<typeof legalStageSchema>;

/** Severity of a case or an alert: 0 (info) to 3 (critical). */
export const SEVERITIES = [0, 1, 2, 3] as const;
export const severitySchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type Severity = z.infer<typeof severitySchema>;

/** Source reliability tier: 1 official, 2 established media and trade press, 3 aggregator or unknown. */
export const SOURCE_TIERS = [1, 2, 3] as const;
export const sourceTierSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type SourceTier = z.infer<typeof sourceTierSchema>;

/** Kind of source (CLAUDE.md §5, §8). */
export const SOURCE_KINDS = ["api", "rss", "sitemap", "html", "gdelt"] as const;
export const sourceKindSchema = z.enum(SOURCE_KINDS);
export type SourceKind = z.infer<typeof sourceKindSchema>;

/** Alert-bot sending mode. Real sending happens only in `live` (CLAUDE.md §4). */
export const NOTIFY_MODES = ["sandbox", "live"] as const;
export const notifyModeSchema = z.enum(NOTIFY_MODES);
export type NotifyMode = z.infer<typeof notifyModeSchema>;

/** Brief languages (TASKS.md D2). */
export const LANGUAGES = ["en", "nl", "fr", "de"] as const;
export const languageSchema = z.enum(LANGUAGES);
export type Language = z.infer<typeof languageSchema>;

/** TSOs in scope (CLAUDE.md §1). */
export const TSOS = ["elia", "50hertz"] as const;
export const tsoSchema = z.enum(TSOS);
export type Tso = z.infer<typeof tsoSchema>;

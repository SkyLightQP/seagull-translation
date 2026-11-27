import { z } from "zod"

export const HOST_NAME = "me.daegyeo.seagull_translator"

export const LangCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/)
  .brand<"LangCode">()
export type LangCode = z.infer<typeof LangCodeSchema>

export function asLangCode(raw: string): LangCode {
  return LangCodeSchema.parse(raw)
}

export const SourceLangSettingSchema = z.union([z.literal("auto"), LangCodeSchema])
export type SourceLangSetting = z.infer<typeof SourceLangSettingSchema>

export const TermSchema = z.object({
  term: z.string(),
  translation: z.string(),
  meaning: z.string(),
})
export type Term = z.infer<typeof TermSchema>

export const TranslateErrorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("host-missing") }),
  z.object({ kind: z.literal("cli-missing") }),
  z.object({ kind: z.literal("cli-auth") }),
  z.object({ kind: z.literal("timeout") }),
  z.object({ kind: z.literal("bad-output"), detail: z.string() }),
  z.object({ kind: z.literal("marker-mismatch") }),
])
export type TranslateError = z.infer<typeof TranslateErrorSchema>

const FATAL_ERROR_KINDS: ReadonlySet<TranslateError["kind"]> = new Set(["host-missing", "cli-missing", "cli-auth"])

export function isFatalError(error: TranslateError): boolean {
  return FATAL_ERROR_KINDS.has(error.kind)
}

export const HostRequestSchema = z.object({
  type: z.literal("translate"),
  targetLang: LangCodeSchema,
  sourceLang: SourceLangSettingSchema,
  pageLangHint: z.string().nullable(),
  items: z.array(z.object({ id: z.number().int().nonnegative(), text: z.string(), markerOrderRetry: z.boolean().optional() })),
})
export type HostRequest = z.infer<typeof HostRequestSchema>

const MARKER_TOKENS = /<\/?\d+\/?>/g

export function markerTokens(text: string): string[] {
  return text.match(MARKER_TOKENS) ?? []
}

export const HostItemResultSchema = z.object({
  id: z.number().int(),
  sourceLang: LangCodeSchema,
  translation: z.string(),
  terms: z.array(TermSchema),
})
export type HostItemResult = z.infer<typeof HostItemResultSchema>

export const HostResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), items: z.array(HostItemResultSchema) }),
  z.object({ ok: z.literal(false), error: TranslateErrorSchema }),
])
export type HostResponse = z.infer<typeof HostResponseSchema>

export const ClaudeOutputSchema = z.object({ items: z.array(HostItemResultSchema) })

export function claudeOutputJsonSchema(): object {
  return z.toJSONSchema(ClaudeOutputSchema, { target: "draft-07" })
}

export function parseHostRequest(raw: unknown): HostRequest {
  return HostRequestSchema.parse(raw)
}

export function parseHostResponse(raw: unknown): HostResponse {
  const parsed = HostResponseSchema.safeParse(raw)
  if (parsed.success) return parsed.data
  return { ok: false, error: { kind: "bad-output", detail: z.prettifyError(parsed.error) } }
}

const DEFAULT_TARGET_LANG = asLangCode("ko")

export const SettingsSchema = z.object({
  targetLang: LangCodeSchema.catch(DEFAULT_TARGET_LANG),
  sourceLang: SourceLangSettingSchema.catch("auto"),
})
export type Settings = z.infer<typeof SettingsSchema>

export const DEFAULT_SETTINGS: Settings = { targetLang: DEFAULT_TARGET_LANG, sourceLang: "auto" }

export function parseSettings(raw: unknown): Settings {
  const parsed = SettingsSchema.safeParse(raw)
  return parsed.success ? parsed.data : DEFAULT_SETTINGS
}

export const ViewSchema = z.enum(["translated", "original"])
export type View = z.infer<typeof ViewSchema>

export const VocabEntrySchema = TermSchema.extend({
  count: z.number().int(),
  firstBlockId: z.number().int(),
})
export type VocabEntry = z.infer<typeof VocabEntrySchema>

export const PageStatusSchema = z.object({
  active: z.boolean(),
  total: z.number().int(),
  translated: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
  inFlight: z.number().int(),
  detectedSourceLang: LangCodeSchema.nullable(),
  targetLang: LangCodeSchema,
  view: ViewSchema,
  fatalError: TranslateErrorSchema.nullable(),
  vocab: z.array(VocabEntrySchema),
})
export type PageStatus = z.infer<typeof PageStatusSchema>

export const PopupCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("get-status") }),
  z.object({ type: z.literal("set-view"), view: ViewSchema }),
  z.object({ type: z.literal("retry-failed") }),
  z.object({ type: z.literal("reveal-term"), term: z.string() }),
])
export type PopupCommand = z.infer<typeof PopupCommandSchema>

export const BackgroundRequestSchema = z.object({
  type: z.literal("translate-batch"),
  request: HostRequestSchema,
})
export type BackgroundRequest = z.infer<typeof BackgroundRequestSchema>

export const StatusBroadcastSchema = z.object({
  type: z.literal("status"),
  status: PageStatusSchema,
})
export type StatusBroadcast = z.infer<typeof StatusBroadcastSchema>

import { asLangCode, type LangCode } from "./protocol"

export const TARGET_LANGUAGES: readonly { code: LangCode; label: string }[] = [
  { code: asLangCode("ko"), label: "한국어" },
  { code: asLangCode("en"), label: "영어" },
  { code: asLangCode("ja"), label: "일본어" },
  { code: asLangCode("zh-CN"), label: "중국어 (간체)" },
  { code: asLangCode("zh-TW"), label: "중국어 (번체)" },
  { code: asLangCode("es"), label: "스페인어" },
  { code: asLangCode("fr"), label: "프랑스어" },
  { code: asLangCode("de"), label: "독일어" },
]

const SCRIPT_BY_PRIMARY_LANG: Readonly<Record<string, RegExp>> = {
  ko: /\p{Script=Hangul}/u,
  ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/u,
  zh: /\p{Script=Han}/u,
}

export function isMostlyTargetScript(text: string, targetLang: LangCode): boolean {
  const targetScript = SCRIPT_BY_PRIMARY_LANG[targetLang.split("-")[0] ?? ""]
  if (!targetScript) return false
  const letters = text.match(/\p{L}/gu) ?? []
  if (letters.length === 0) return false
  const targetLetters = letters.filter((letter) => targetScript.test(letter)).length
  return targetLetters / letters.length >= 0.5
}

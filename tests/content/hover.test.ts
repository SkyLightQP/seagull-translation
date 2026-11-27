// @vitest-environment happy-dom
import { describe, expect, it } from "vitest"
import { findTermRanges } from "../../src/content/hover"

function text(data: string): Text {
  const node = document.createTextNode(data)
  document.body.append(node)
  return node
}

describe("findTermRanges", () => {
  it("두 텍스트 노드에 걸친 번역어도 범위를 찾는다", () => {
    document.body.innerHTML = ""
    const first = text("속도 ")
    const second = text("제한은 중요합니다")
    const ranges = findTermRanges([first, second], "속도 제한")
    expect(ranges).toHaveLength(1)
    expect(ranges[0]?.toString()).toBe("속도 제한")
    expect(ranges[0]?.startContainer).toBe(first)
    expect(ranges[0]?.endContainer).toBe(second)
  })

  it("같은 번역어가 여러 번 나오면 모두 찾는다", () => {
    document.body.innerHTML = ""
    expect(findTermRanges([text("캐시를 비우면 캐시가 다시 찬다")], "캐시")).toHaveLength(2)
  })

  it("비어 있는 텍스트 노드를 건너뛴다", () => {
    document.body.innerHTML = ""
    const ranges = findTermRanges([text(""), text("엔드포인트"), text("")], "엔드포인트")
    expect(ranges.map((range) => range.toString())).toEqual(["엔드포인트"])
  })

  it("번역어가 번역문에 없으면 빈 배열", () => {
    document.body.innerHTML = ""
    expect(findTermRanges([text("요청 수 상한")], "속도 제한")).toEqual([])
  })
})

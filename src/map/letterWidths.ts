/** 글자마다의 폭을 한 번만 재 두고 더한다. 이름을 통째로 재면 폰에서 1초 넘게 걸린다. */
export class LetterWidths {
  /** 글자 크기를 1로 친 값이다. */
  private readonly widths = new Map<string, number>();

  of(context: CanvasRenderingContext2D, name: string, size: number): number {
    let width = 0;
    for (const letter of name) {
      // 한글은 어느 글자나 폭이 같다.
      const sample = letter >= "가" && letter <= "힣" ? "가" : letter;
      let letterWidth = this.widths.get(sample);
      if (letterWidth === undefined) {
        letterWidth = context.measureText(sample).width / size;
        this.widths.set(sample, letterWidth);
      }
      width += letterWidth * size;
    }
    return width;
  }

  /** 글꼴이 바뀌면 폭을 다시 잰다. */
  forget(): void {
    this.widths.clear();
  }
}

/** 지도에 칠하는 색. 값은 styles/tokens.css에 있다. */
export interface Palette {
  land: string;
  water: string;
  railway: string;
  ink: string;
  dim: string;
  exit: string;
  exitDim: string;
  font: string;
}

export function readPalette(element: Element): Palette {
  const style = getComputedStyle(element);
  const color = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    land: color("land"),
    water: color("water"),
    railway: color("railway"),
    ink: color("ink"),
    dim: color("ink-dim"),
    exit: color("exit"),
    exitDim: color("exit-dim"),
    font: style.fontFamily
  };
}

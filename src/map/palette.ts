/** 지도에 칠하는 색. 값은 styles/tokens.css에 있다. */
export interface Palette {
  land: string;
  water: string;
  railway: string;
  /** 다가가야 보이는 것들 */
  green: string;
  building: string;
  path: string;
  street: string;
  road: string;
  crossing: string;
  lamp: string;
  amber: string;
  ember: string;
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
    green: color("green"),
    building: color("building"),
    path: color("path"),
    street: color("street"),
    road: color("road"),
    crossing: color("crossing"),
    lamp: color("lamp"),
    amber: color("amber"),
    ember: color("ember"),
    ink: color("ink"),
    dim: color("ink-dim"),
    exit: color("exit"),
    exitDim: color("exit-dim"),
    font: style.fontFamily
  };
}

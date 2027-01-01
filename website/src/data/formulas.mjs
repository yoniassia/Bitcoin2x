// HTML for the display formulas in src/papers/*.md, keyed by their TeX source.
const v = (s) => `<i>${s}</i>`;
const frac = (a, b) => `<span class="frac"><span>${a}</span><span>${b}</span></span>`;
export const FORMULAS = {
  "p(a, r) = \\min\\left( b_a \\cdot m(r),\\; c_a \\right)": `${v("p")}(${v("a")}, ${v("r")}) = min( ${v("b")}<sub>${v("a")}</sub> · ${v("m")}(${v("r")}), ${v("c")}<sub>${v("a")}</sub> )`,
  "p^{*} = s \\cdot V - c_{\\text{other}}": `${v("p")}<sup>*</sup> = ${v("s")} · ${v("V")} − ${v("c")}<sub>other</sub>`,
  "Q \\le \\frac{A}{p}": `${v("Q")} ≤ ${frac(v("A"), v("p"))}`,
};

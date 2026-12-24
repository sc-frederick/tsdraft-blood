// A style of a file whose own font was given, for a font kept beside a style.
import { readFileSync } from "node:fs";
import { readTextFont, withTextFonts } from "../src/text-font.ts";

const file = "JetBrainsMono-Regular.ttf";
const bytes = readFileSync(new URL("../cli/assets/fonts/" + file, import.meta.url));
const read = { textStyles: [{ name: "Notes", family: "JetBrains Mono" }] };

export const measuredStyle = withTextFonts(read, [readTextFont(file, bytes)]).textStyles[0];

/**
 * Full-width horizontal border for the current JSX surface.
 *
 * `currentTheme()` is read inside `paint` so a theme switch changes the glyph
 * and the default border color without rebuilding the node. The caller may
 * supply a color function (e.g. a warning-colored border); absent one, the
 * theme's `border` color is used.
 */
import { jsx, type JSXNode } from "@oh-my-pi/pi-tui";
import { currentTheme } from "@oh-my-pi/pi-tui/theme";

export function DynamicBorder(color?: (str: string) => string): JSXNode {
	return jsx("canvas", {
		paint: (width: number) => {
			const theme = currentTheme();
			const paint = color ?? ((text: string) => theme.fg("border", text));
			return [paint(theme.symbols.box.horizontal.repeat(Math.max(1, width)))];
		},
	});
}

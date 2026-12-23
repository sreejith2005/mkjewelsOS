import type { FunctionComponent, SVGProps } from "react";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "ref"> & Readonly<{
  size?: number | string;
  /** Filled for the selected tab, two-tone inside a tinted tile. Icons without that drawing show the regular one. */
  weight?: "regular" | "fill" | "duotone";
}>;
export type IconType = FunctionComponent<IconProps>;
/** The name the pages used before; the same type. */
export type LucideIcon = IconType;

/** One Phosphor icon: the regular drawing and, when given, the filled and the two-tone shape. */
export function createIcon(regular: string, fill?: string, duotone?: string): IconType {
  return function Icon({ size = 24, weight = "regular", strokeWidth: _strokeWidth, children, ...props }: IconProps) {
    return (
      <svg aria-hidden={props["aria-label"] ? undefined : true} fill="currentColor" height={size} viewBox="0 0 256 256" width={size} xmlns="http://www.w3.org/2000/svg" {...props}>
        {weight === "duotone" && duotone ? <path d={duotone} opacity="0.22" /> : null}
        <path d={weight === "fill" && fill ? fill : regular} />
        {children}
      </svg>
    );
  };
}

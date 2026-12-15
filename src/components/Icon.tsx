import { useState, type CSSProperties } from "react";
import { iconPaths, type IconName } from "./icons";

export type { IconName };

interface IconProps {
  name: IconName;
  size?: number;
  flip?: boolean;
  className?: string;
  style?: CSSProperties;
}

const QURAN_BOOK_ICON_SOURCE = "https://cdn-icons-png.flaticon.com/512/9960/9960119.png";

const assetSources: Partial<Record<IconName, string>> = {
  mosque: "https://www.svgrepo.com/show/109246/mosque.svg",
  tasbih: "https://cdn-icons-png.flaticon.com/512/7321/7321107.png",
};

function AssetIcon({ name, size, className, style }: IconProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const source = assetSources[name]!;
  return (
    <span className={`icon asset-icon-wrap ${className}`} aria-hidden="true" style={{ width: size, height: size, ...style }}>
      {loaded && !failed ? (
        <span className="asset-icon-mask" style={{ maskImage: `url("${source}")`, WebkitMaskImage: `url("${source}")` }} />
      ) : (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
          <path d={iconPaths[name]} />
        </svg>
      )}
      <img className="asset-icon-preload" src={source} alt="" aria-hidden="true"
        onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
    </span>
  );
}

/** Inline SVG icons. The mosque and Tasbih icons use the supplied assets when online. */
export function Icon({ name, size = 20, flip = false, className = "", style }: IconProps) {
  if (name === "quranBook") {
    return (
      <span
        className={`icon quran-book-icon ${className}`}
        aria-hidden="true"
        style={{
          display: "inline-block",
          flex: "0 0 auto",
          width: size,
          height: size,
          backgroundColor: "currentColor",
          WebkitMaskImage: `url("${QURAN_BOOK_ICON_SOURCE}")`,
          maskImage: `url("${QURAN_BOOK_ICON_SOURCE}")`,
          WebkitMaskRepeat: "no-repeat",
          maskRepeat: "no-repeat",
          WebkitMaskPosition: "center",
          maskPosition: "center",
          WebkitMaskSize: "contain",
          maskSize: "contain",
          ...style,
        }}
      />
    );
  }
  if (name === "mosque" || name === "tasbih") {
    return <AssetIcon name={name} size={size} className={`${flip ? "icon-flip" : ""} ${className}`} style={style} />;
  }
  return (
    <svg className={`icon${flip ? " icon-flip" : ""} ${className}`} width={size} height={size}
      viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" style={style}>
      <path d={iconPaths[name]} />
    </svg>
  );
}

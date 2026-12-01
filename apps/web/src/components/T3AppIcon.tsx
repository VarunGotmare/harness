// The production icon, as GitHub shows the VZN app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/t3-black-web-icon-192x192.png";

// Matches the icon's own corner radius, clipping the soft corner shadow baked into the PNG.
const ICON_SHAPE = { borderRadius: "23.5%" };

export function T3AppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} style={ICON_SHAPE} />;
}

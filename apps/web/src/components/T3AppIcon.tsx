// The production icon, as GitHub shows the VZN app, whatever this build's channel.
import appIconUrl from "../../../../assets/prod/t3-black-web-icon-192x192.png";
import { cn } from "~/lib/utils";

export function T3AppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={cn("rounded-[23.5%]", props.className)} />;
}

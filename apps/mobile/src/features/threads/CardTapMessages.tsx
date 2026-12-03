import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

export interface SentCardTap {
  readonly messageId: string;
  readonly text: string;
}

/** The messages a reply's card taps sent, behind "Show message". */
export function CardTapMessages({ sent }: { readonly sent: ReadonlyArray<SentCardTap> }) {
  const gt = useGT();
  const [shown, setShown] = useState(false);
  if (sent.length === 0) return null;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: shown }}
        className="min-h-[44px] justify-center"
        onPress={() => setShown((value) => !value)}
      >
        <Text className="text-xs text-foreground-muted">
          {shown ? gt("Hide message") : gt("Show message")}
        </Text>
      </Pressable>
      {shown
        ? sent.map(({ messageId, text }) => (
            <Text key={messageId} selectable className="text-xs text-foreground-muted">
              {text}
            </Text>
          ))
        : null}
    </>
  );
}

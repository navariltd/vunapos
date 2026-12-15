import { Button } from "../../../components/ui/Button";
import type { KitchenSoundControl } from "../hooks/useKitchenSound";

export function SoundActivationButton({ sound }: { sound: KitchenSoundControl }) {
  if (!sound.configured || sound.enabled) return null;
  return <Button variant="ghost" size="sm" onClick={() => void sound.enable()}>
    {sound.error ? "Retry sound" : "Enable sound"}
  </Button>;
}

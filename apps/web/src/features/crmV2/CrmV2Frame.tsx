import { Plus, Search } from "@/components/icons";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";

/** New Walk-in, or a look-up for someone who may not add walk-ins. */
export function NewWalkinButton({ canRegister, onClick, className }: { canRegister: boolean; onClick: () => void; className?: string }) {
  return (
    <Button className={cn("min-h-11 shrink-0 rounded-full px-5", className)} onClick={onClick} type="button" variant={canRegister ? "primary" : "secondary"}>
      {canRegister ? <><Plus aria-hidden className="h-4 w-4" />New Walk-in</> : <><Search aria-hidden className="h-4 w-4" />Find a client</>}
    </Button>
  );
}

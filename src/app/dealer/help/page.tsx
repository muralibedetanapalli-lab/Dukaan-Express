import { KbIndex } from "@/components/kb/kb-pages";

export const metadata = { title: "Knowledge base" };

export default function DealerHelpPage() {
  return <KbIndex who="dealer" base="/dealer/help" />;
}

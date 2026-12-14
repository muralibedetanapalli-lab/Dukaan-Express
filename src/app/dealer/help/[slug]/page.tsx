import { KbArticlePage } from "@/components/kb/kb-pages";
import { KB_ARTICLES } from "@/content/kb/articles";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return { title: KB_ARTICLES.find((a) => a.slug === slug)?.title ?? "Knowledge base" };
}

export default async function DealerHelpArticle({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <KbArticlePage who="dealer" base="/dealer/help" slug={slug} />;
}

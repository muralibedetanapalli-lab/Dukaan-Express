import { getSessionUser } from "@/server/auth/session";
import { KbArticlePage } from "@/components/kb/kb-pages";
import { KB_ARTICLES } from "@/content/kb/articles";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return { title: KB_ARTICLES.find((a) => a.slug === slug)?.title ?? "Knowledge base" };
}

export default async function ShopHelpArticle({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = (await getSessionUser())!;
  return <KbArticlePage who={user.role === "SHOP_OWNER" ? "owner" : "staff"} base="/shop/help" slug={slug} />;
}

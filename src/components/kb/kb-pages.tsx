import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, BookOpen, Clock, Download } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/misc";
import { articlesFor, KB_GROUPS, type KbAudience } from "@/content/kb/articles";
import { headingsOf, Markdown } from "./markdown";

/** Knowledge base home: every manual and guide this person can use, by group. `base` is where it lives (/shop/help, /dealer/help). */
export function KbIndex({ who, base }: { who: KbAudience; base: string }) {
  const list = articlesFor(who);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Knowledge base" description="Manuals and how-to guides for Dukaan Partner. Open any guide, or download the full manual." />
      <div className="space-y-6">
        {KB_GROUPS.map((g) => {
          const items = list.filter((a) => a.group === g);
          if (!items.length) return null;
          return (
            <section key={g} className="space-y-2">
              <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">{g}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {items.map((a) => (
                  <Link key={a.slug} href={`${base}/${a.slug}`} className="group">
                    <Card className="h-full gap-1.5 p-4 transition group-hover:border-primary/50 group-hover:shadow-md">
                      <p className="flex items-center gap-2 font-semibold">
                        <BookOpen className="size-4 shrink-0 text-primary" />
                        <span className="flex-1">{a.title}</span>
                        <ArrowRight className="size-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
                      </p>
                      <p className="text-sm text-muted-foreground">{a.summary}</p>
                      <p className="mt-auto flex items-center gap-1 pt-1 text-xs text-muted-foreground">
                        <Clock className="size-3" /> {a.minutes} min read{a.download ? " · Word download" : ""}
                      </p>
                    </Card>
                  </Link>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** One article, with "On this page" for long ones and links to the rest. */
export function KbArticlePage({ who, base, slug }: { who: KbAudience; base: string; slug: string }) {
  const list = articlesFor(who);
  const a = list.find((x) => x.slug === slug);
  if (!a) notFound();
  const toc = headingsOf(a.body);
  const others = list.filter((x) => x.slug !== a.slug);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        back={{ href: base, label: "Knowledge base" }}
        title={a.title}
        description={a.summary}
        actions={
          a.download ? (
            <Button asChild variant="outline">
              <a href={a.download.href} download>
                <Download className="size-4" /> {a.download.label}
              </a>
            </Button>
          ) : undefined
        }
      />
      {toc.length > 3 && (
        <Card className="mb-6 gap-2 p-4">
          <p className="text-sm font-semibold">On this page</p>
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {toc.map((h) => (
              <li key={h.id}>
                <a href={`#${h.id}`} className="text-primary hover:underline">
                  {h.text}
                </a>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <article>
        <Markdown source={a.body} base={base} />
      </article>
      {others.length > 0 && (
        <div className="mt-10 border-t pt-6">
          <p className="mb-3 text-sm font-semibold text-muted-foreground">More guides</p>
          <div className="flex flex-wrap gap-2">
            {others.map((o) => (
              <Button key={o.slug} asChild variant="outline" size="sm">
                <Link href={`${base}/${o.slug}`}>{o.title}</Link>
              </Button>
            ))}
          </div>
          <Button asChild variant="ghost" size="sm" className="mt-4">
            <Link href={base}>
              <ArrowLeft className="size-4" /> All guides
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
}

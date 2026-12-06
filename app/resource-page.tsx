import type { ReactNode } from "react";
import { resourcePages, type ResourcePageId } from "@/lib/resource-pages";
import { ConsoleHeader } from "./market-header";
import "./resource-page.css";

type Section = { id: string; title: string; body: ReactNode };

export function ResourcePage({
  page,
  summary,
  sections,
  updated,
}: {
  page: ResourcePageId;
  summary: string;
  sections: Section[];
  updated?: string;
}) {
  return (
    <>
      <ConsoleHeader active={page} />
      <main className="resource-page">
        <header className="resource-heading">
          <h1>{resourcePages[page].title}</h1>
          <p>{summary}</p>
          {updated && (
            <p className="resource-date">
              Last updated{" "}
              <time dateTime={updated}>
                {new Intl.DateTimeFormat("en-GB", {
                  dateStyle: "long",
                  timeZone: "UTC",
                }).format(new Date(updated))}
              </time>
            </p>
          )}
        </header>
        <div className="resource-layout">
          <nav className="resource-index" aria-label="On this page">
            <h2>On this page</h2>
            <ul>
              {sections.map((s) => (
                <li key={s.id}>
                  <a href={"#" + s.id}>{s.title}</a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="resource-article">
            {sections.map((s) => (
              <section
                key={s.id}
                id={s.id}
                aria-labelledby={s.id + "-heading"}
                tabIndex={-1}
              >
                <h2 id={s.id + "-heading"}>{s.title}</h2>
                {s.body}
              </section>
            ))}
            <nav className="resource-related" aria-label="Related pages">
              {Object.entries(resourcePages)
                .filter(([id]) => id !== page)
                .map(([id, item]) => (
                  <a key={id} href={item.href}>
                    {item.title}
                  </a>
                ))}
            </nav>
          </div>
        </div>
      </main>
    </>
  );
}

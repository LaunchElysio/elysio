export const resourcePages = {
  docs: { title: "Documentation", href: "/docs" },
  terms: { title: "Terms and Conditions", href: "/terms" },
  legal: { title: "Legal", href: "/legal" },
} as const;

export type ResourcePageId = keyof typeof resourcePages;

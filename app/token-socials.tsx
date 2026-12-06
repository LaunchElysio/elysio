import { socialLabels, type SocialLinks } from "@/lib/token-profile";
export function TokenSocials({ links }: { links?: SocialLinks }) {
  if (!links || !Object.keys(links).length) return null;
  return (
    <span className="token-socials" aria-label="Token links">
      {(Object.keys(socialLabels) as (keyof SocialLinks)[]).map(
        (key) =>
          links[key] && (
            <a
              key={key}
              href={links[key]}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
            >
              {socialLabels[key]}
            </a>
          ),
      )}
    </span>
  );
}

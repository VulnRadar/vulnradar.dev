import { ImageResponse } from "next/og";
import { APP_NAME } from "@/lib/config/constants";
import {
  OgCheckCard,
  OgMessageCard,
  OG_APP_HOST,
  OG_SIZE,
  OG_CONTENT_TYPE,
} from "@/app/_og/card";
import { getCheckById, getCategoryLabel } from "@/lib/seo/checks-content";

export const alt = `Security check reference on ${APP_NAME}`;
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

// The ~749 check pages are the main organic surface and every one of them used
// to unfurl with the same marketing card, so nothing in a search or social
// preview distinguished "Missing HSTS" from "Exposed .git directory".
export default async function OpengraphImage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const check = getCheckById(id);

  if (!check) {
    return new ImageResponse(
      <OgMessageCard
        where={`${OG_APP_HOST}/checks`}
        headline="That check"
        accent="does not exist"
        subline="It may have been renamed or retired."
      />,
      size,
    );
  }

  return new ImageResponse(
    <OgCheckCard
      category={getCategoryLabel(check.category)}
      headline={check.title}
      subline={check.description}
      severity={check.severity}
      hasFixSteps={check.fixSteps.length > 0}
    />,
    size,
  );
}

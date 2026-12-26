import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { CHANGELOG_ONLY, sectionMessages } from "@/lib/i18n/client-messages";

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const messages = await getMessages();
  return (
    <NextIntlClientProvider
      messages={sectionMessages(messages, CHANGELOG_ONLY)}
    >
      {children}
    </NextIntlClientProvider>
  );
}

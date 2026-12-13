import { APP_NAME } from "@/lib/config/constants";

export interface ContactCategory {
  id: string;
  label: string;
  desc: string;
}

export interface StaffRole {
  id: string;
  label: string;
  desc: string;
}

export const CATEGORIES: ContactCategory[] = [
  {
    id: "ticket",
    label: "Support Ticket",
    desc: "Open a tracked, two-way thread with our team",
  },
  {
    id: "bug",
    label: "Bug Report",
    desc: "Something is broken or not working",
  },
  {
    id: "feature",
    label: "Feature Request",
    desc: "Suggest a new feature or improvement",
  },
  {
    id: "security",
    label: "Security Issue",
    desc: "Report a vulnerability responsibly",
  },
  {
    id: "help",
    label: "General Help",
    desc: `Need help using ${APP_NAME}`,
  },
  {
    id: "billing",
    label: "Billing Issue",
    desc: "Payment or subscription help",
  },
  {
    id: "enterprise",
    label: "Enterprise",
    desc: "Team plans & partnerships",
  },
  {
    id: "staff_application",
    label: "Apply for Staff",
    desc: `Join the ${APP_NAME} team`,
  },
  {
    id: "feedback",
    label: "Feedback",
    desc: "Share your thoughts with us",
  },
];

export const STAFF_ROLES: StaffRole[] = [
  {
    id: "support",
    label: "Support Agent",
    desc: "Help users with technical issues and questions",
  },
  {
    id: "moderator",
    label: "Community Moderator",
    desc: "Enforce policies and maintain community standards",
  },
  {
    id: "content",
    label: "Content Creator",
    desc: "Create tutorials, docs, and educational content",
  },
];

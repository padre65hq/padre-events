import { currentStaff } from "@/lib/popup-staff/auth";

/**
 * Setup (boxes, location, pop-up switch, customer download) still needs a
 * device set up once with the private link: these change the shop's setup
 * or expose customer details.
 */
export default async function SetupLayout({ children }: { children: React.ReactNode }) {
  const s = await currentStaff();
  if (!s) {
    return (
      <p className="sr-empty">
        Setup is only available on a phone set up with the private setup link.
      </p>
    );
  }
  return <>{children}</>;
}

export default function MacrocycleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The global app nav now lives in the (authed) shell (AppNav). This layout
  // just provides the <main> landmark for macrocycle routes; pages under it render no <main> of
  // their own, so landmarks don't nest (#1860).
  return <main>{children}</main>;
}

import ScrollToTopOnEnter from './ScrollToTopOnEnter';

/**
 * A template, not the layout, so it mounts again on each move between Settings pages (#1881).
 * https://nextjs.org/docs/app/api-reference/file-conventions/template
 */
export default function SettingsTemplate({ children }: { children: React.ReactNode }) {
  return (
    <>
      <ScrollToTopOnEnter />
      {children}
    </>
  );
}

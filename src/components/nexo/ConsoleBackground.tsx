/** Full-screen themed backdrop for a console page; uses dedicated console art when available or reads palette CSS vars. */
export function ConsoleBackground({
  themeKey,
  background,
}: {
  themeKey: string;
  background?: string | undefined;
}) {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-background"
    >
      {background ? (
        <>
          <img
            key={background}
            src={background}
            alt=""
            width={1920}
            height={1088}
            className="animate-bg-in absolute inset-0 h-full w-full object-cover object-center"
          />
          <div
            key={themeKey}
            className="animate-bg-in bg-console-tint absolute inset-0 opacity-25"
          />
          <div
            className="absolute inset-0"
            style={{
              backgroundImage:
                "linear-gradient(90deg, rgba(5, 7, 12, 0.72) 0%, rgba(5, 7, 12, 0.36) 38%, rgba(5, 7, 12, 0.42) 100%), linear-gradient(180deg, rgba(5, 7, 12, 0.56) 0%, rgba(5, 7, 12, 0.14) 24%, rgba(5, 7, 12, 0.14) 78%, rgba(5, 7, 12, 0.68) 100%)",
            }}
          />
        </>
      ) : (
        <div key={themeKey} className="animate-bg-in bg-console absolute inset-0" />
      )}
      <div className="scanlines absolute inset-0 opacity-20" />
    </div>
  );
}

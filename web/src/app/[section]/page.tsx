export function generateStaticParams() {
  return ["stores", "quality", "performance", "pipeline", "sql"].map(
    (section) => ({ section }),
  );
}
export default function Page() {
  return null;
}

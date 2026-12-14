export default function SourceBadge({ source }) {
  return (
    <span className={`source-badge${source === 'WHATSAPP' ? ' source-badge-whatsapp' : ''}`}>
      {source}
    </span>
  );
}

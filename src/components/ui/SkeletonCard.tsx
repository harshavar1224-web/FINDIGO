export function SkeletonCard() {
  return (
    <div className="rounded-2xl border border-[#C5CDD1] bg-white overflow-hidden animate-pulse">
      <div className="h-44 bg-[#C0C8CA]/50" />
      <div className="p-5 space-y-3">
        <div className="h-4 w-2/3 bg-[#C0C8CA]/60 rounded" />
        <div className="h-3 w-1/2 bg-[#D4D8DD]/70 rounded" />
        <div className="h-3 w-full bg-[#D4D8DD]/70 rounded" />
      </div>
    </div>
  );
}

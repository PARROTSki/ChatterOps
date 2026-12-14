import clsx from 'clsx';

/** A loading placeholder: give it a size with classes, e.g. <Skeleton className="h-4 w-32" />. */
export function Skeleton({ className, rounded = 'rounded-md' }: { className?: string; rounded?: string }) {
  return <div aria-hidden className={clsx('skeleton', rounded, className)} />;
}

/** A few lines of text that are still loading. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={clsx('flex flex-col gap-2', className)} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={clsx('h-3', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}

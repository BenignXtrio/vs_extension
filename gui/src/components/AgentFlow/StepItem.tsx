export function StepItem({ title = 'Step' }: { title?: string }) {
  return <div className="step-item"><span>Pending</span><strong>{title}</strong></div>
}

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { DateInput } from './DateInput'
import { inputClass } from './inputClass'

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: ReactNode
  hint?: ReactNode
  error?: string | null
  labelRight?: ReactNode
  mono?: boolean
}

export { inputClass }

/**
 * Day-first dates: a program that calls this once (Kontabilist) gets its <Input type="date" | "month"> as DateInput –
 * "07.12.2026" whatever the system language – instead of the browser's own field. The till app keeps the native one.
 */
let dayFirstDates = false
export function setDayFirstDates(on = true) {
  dayFirstDates = on
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, labelRight, mono, className, id, ...rest },
  ref,
) {
  const autoId = useId()
  const inputId = id ?? autoId
  if (dayFirstDates && (rest.type === 'date' || rest.type === 'month')) {
    const { type, value, onChange, min, max, disabled, required, autoFocus, placeholder, name, title } = rest
    return (
      <DateInput
        label={label}
        hint={hint}
        error={error}
        labelRight={labelRight}
        id={inputId}
        className={className}
        month={type === 'month'}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        disabled={disabled}
        required={required}
        autoFocus={autoFocus}
        placeholder={placeholder}
        name={name}
        title={title}
        aria-label={rest['aria-label']}
      />
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      {(label || labelRight) && (
        <div className="flex items-center justify-between">
          {label && (
            <label htmlFor={inputId} className="text-[13px] font-medium text-[#344054]">
              {label}
            </label>
          )}
          {labelRight}
        </div>
      )}
      <input
        ref={ref}
        id={inputId}
        className={cn(inputClass, mono && 'font-mono font-semibold tracking-wide', error && 'border-warn-700', className)}
        aria-invalid={error ? true : undefined}
        {...rest}
      />
      {error ? (
        <p className="text-[13px] text-warn-700">{error}</p>
      ) : hint ? (
        <p className="text-[13px] text-muted">{hint}</p>
      ) : null}
    </div>
  )
})

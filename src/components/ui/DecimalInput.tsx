import { forwardRef, useState, type ChangeEvent, type FocusEvent } from 'react'
import { cleanDecimalText, formatDecimal, isBlankDecimal, parseDecimal } from '@/lib/decimal'
import { Input, type InputProps } from './Input'

export interface DecimalInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'defaultValue'> {
  value: number | null | undefined
  /** Called on every keystroke with the parsed number; `empty` is true when the field holds no number. */
  onValue: (n: number, empty: boolean) => void
  /** Decimals shown at least when the value is displayed or the field is left (2 for amounts and prices). */
  decimals?: number
  /** Show 0 as an empty field (default true). */
  blankZero?: boolean
  allowNegative?: boolean
  /** A plain <input> (for table cells) instead of the labelled field. */
  bare?: boolean
}

/**
 * A number field that takes a decimal comma: "12," stays as typed while "50" follows, the value is 12.5,
 * and it is shown again as "12,50". The typed text is kept until the value changes from outside.
 */
export const DecimalInput = forwardRef<HTMLInputElement, DecimalInputProps>(function DecimalInput(
  { value, onValue, decimals = 0, blankZero = true, allowNegative = true, bare, onBlur, ...rest },
  ref,
) {
  const show = (n: number | null | undefined) => formatDecimal(n, decimals, blankZero)
  const [text, setText] = useState(() => show(value))
  const [prev, setPrev] = useState(value)
  // the value changed from outside (another field, a reset, a clamp): show it, unless the text already means it
  if (!Object.is(prev, value)) {
    setPrev(value)
    if (parseDecimal(text) !== (value ?? 0)) setText(show(value))
  }
  const props = {
    ...rest,
    ref,
    inputMode: 'decimal' as const,
    autoComplete: 'off',
    value: text,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const t = cleanDecimalText(e.target.value, allowNegative)
      setText(t)
      onValue(parseDecimal(t), isBlankDecimal(t))
    },
    onBlur: (e: FocusEvent<HTMLInputElement>) => {
      setText(isBlankDecimal(text) ? '' : show(parseDecimal(text)))
      onBlur?.(e)
    },
  }
  return bare ? <input {...props} /> : <Input {...props} />
})

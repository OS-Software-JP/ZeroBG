import { ChevronDown, ChevronUp } from "lucide-react";
import { forwardRef, useCallback, useEffect, useState } from "react";
import { NumericFormat, type NumericFormatProps } from "react-number-format";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Input } from "./input";

export interface NumberInputProps extends Omit<
  NumericFormatProps,
  "value" | "onValueChange"
> {
  stepper?: number;
  thousandSeparator?: string | boolean;
  placeholder?: string;
  defaultValue?: number;
  min?: number;
  max?: number;
  value?: number;
  suffix?: string;
  prefix?: string;
  onValueChange?: (value: number | undefined) => void;
  fixedDecimalScale?: boolean;
  decimalScale?: number;
  className?: string;
  disabled?: boolean;
  id?: string;
}

export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(
  (
    {
      stepper = 1,
      thousandSeparator,
      placeholder,
      defaultValue,
      min = -Infinity,
      max = Infinity,
      onValueChange,
      fixedDecimalScale = false,
      decimalScale = 0,
      suffix,
      prefix,
      value: controlledValue,
      className,
      disabled,
      id,
      ...props
    },
    ref,
  ) => {
    const [value, setValue] = useState<number | undefined>(
      controlledValue ?? defaultValue,
    );

    useEffect(() => {
      if (controlledValue !== undefined) {
        setValue(controlledValue);
      }
    }, [controlledValue]);

    const handleIncrement = useCallback(() => {
      const newValue = Math.min((value ?? 0) + stepper, max);
      setValue(newValue);
      onValueChange?.(newValue);
    }, [value, stepper, max, onValueChange]);

    const handleDecrement = useCallback(() => {
      const newValue = Math.max((value ?? 0) - stepper, min);
      setValue(newValue);
      onValueChange?.(newValue);
    }, [value, stepper, min, onValueChange]);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "ArrowUp") {
          e.preventDefault();
          handleIncrement();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          handleDecrement();
        }
      },
      [handleIncrement, handleDecrement],
    );

    const handleBlur = useCallback(() => {
      if (value !== undefined) {
        const clampedValue = Math.min(Math.max(value, min), max);
        if (clampedValue !== value) {
          setValue(clampedValue);
          onValueChange?.(clampedValue);
        }
      }
    }, [value, min, max, onValueChange]);

    return (
      <div className={cn("flex items-center", className)}>
        <NumericFormat
          customInput={Input}
          className={cn(
            "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
            "rounded-r-none border-r-0 focus-visible:z-10",
          )}
          value={value}
          onValueChange={(values) => {
            const newValue = values.floatValue;
            setValue(newValue);
            onValueChange?.(newValue);
          }}
          thousandSeparator={thousandSeparator}
          decimalScale={decimalScale}
          fixedDecimalScale={fixedDecimalScale}
          suffix={suffix}
          prefix={prefix}
          placeholder={placeholder}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          getInputRef={ref}
          disabled={disabled}
          id={id}
          {...props}
        />
        <div className="flex flex-col">
          <Button
            type="button"
            variant="outline"
            className="h-[18px] w-6 rounded-l-none rounded-br-none border-b-0 px-0"
            onClick={handleIncrement}
            disabled={disabled || (value !== undefined && value >= max)}
            tabIndex={-1}
          >
            <ChevronUp size={14} />
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-[18px] w-6 rounded-l-none rounded-tr-none px-0"
            onClick={handleDecrement}
            disabled={disabled || (value !== undefined && value <= min)}
            tabIndex={-1}
          >
            <ChevronDown size={14} />
          </Button>
        </div>
      </div>
    );
  },
);

NumberInput.displayName = "NumberInput";

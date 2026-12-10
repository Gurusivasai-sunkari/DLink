import React from 'react';
import { cn } from '../../utils/cn';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export const Input: React.FC<InputProps> = ({
  label,
  hint,
  error,
  className,
  id,
  ...props
}) => (
  <div className="space-y-1.5">
    {label && (
      <label htmlFor={id} className="block text-xs font-semibold text-[#20211F]">
        {label}
        {props.required && <span className="ml-0.5 text-[#A56F52]">*</span>}
      </label>
    )}
    <input
      id={id}
      className={cn(
        'w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-xs text-[#20211F] placeholder:text-[#9C9A92] transition focus:border-[#526457] focus:outline-none',
        error && 'border-[#C66B57]',
        className
      )}
      {...props}
    />
    {error ? (
      <p className="text-[11px] text-[#9E4735]">{error}</p>
    ) : hint ? (
      <p className="text-[11px] text-[#77766F]">{hint}</p>
    ) : null}
  </div>
);

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export const Textarea: React.FC<TextareaProps> = ({
  label,
  error,
  className,
  id,
  ...props
}) => (
  <div className="space-y-1.5">
    {label && (
      <label htmlFor={id} className="block text-xs font-semibold text-[#20211F]">
        {label}
        {props.required && <span className="ml-0.5 text-[#A56F52]">*</span>}
      </label>
    )}
    <textarea
      id={id}
      className={cn(
        'w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-xs text-[#20211F] placeholder:text-[#9C9A92] transition focus:border-[#526457] focus:outline-none',
        error && 'border-[#C66B57]',
        className
      )}
      {...props}
    />
    {error && <p className="text-[11px] text-[#9E4735]">{error}</p>}
  </div>
);

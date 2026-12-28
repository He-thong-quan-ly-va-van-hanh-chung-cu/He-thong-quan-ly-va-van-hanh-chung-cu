import React, { useEffect, useId, useState } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { FormField } from './FormField';

export interface ActionPromptSecondaryField {
  label: string;
  placeholder?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  multiline?: boolean;
  initialValue?: string;
}

export interface ActionPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (values: { primary: string; secondary?: string }) => void | Promise<void>;
  title: string;
  description?: string;
  fieldLabel: string;
  fieldPlaceholder?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  multiline?: boolean;
  initialPrimary?: string;
  secondaryField?: ActionPromptSecondaryField;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'primary' | 'danger' | 'success' | 'violet';
  isLoading?: boolean;
}

export const ActionPromptModal: React.FC<ActionPromptModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  fieldLabel,
  fieldPlaceholder = 'Nhập thông tin...',
  required = true,
  minLength = 3,
  maxLength = 500,
  multiline = true,
  initialPrimary = '',
  secondaryField,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy bỏ',
  confirmVariant = 'primary',
  isLoading = false,
}) => {
  const formId = useId();
  const primaryId = `${formId}-primary`;
  const primaryErrId = `${formId}-primary-err`;
  const secondaryId = `${formId}-secondary`;
  const secondaryErrId = `${formId}-secondary-err`;

  const [primary, setPrimary] = useState(initialPrimary);
  const [secondary, setSecondary] = useState(secondaryField?.initialValue ?? '');
  const [primaryError, setPrimaryError] = useState('');
  const [secondaryError, setSecondaryError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setPrimary(initialPrimary);
      setSecondary(secondaryField?.initialValue ?? '');
      setPrimaryError('');
      setSecondaryError('');
    }
  }, [isOpen, initialPrimary, secondaryField?.initialValue]);

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isLoading) return;

    const cleanPrimary = primary.trim();
    const cleanSecondary = secondary.trim();
    let hasError = false;

    if (required && cleanPrimary.length === 0) {
      setPrimaryError(`Vui lòng nhập ${fieldLabel.toLowerCase()}.`);
      hasError = true;
    } else if (cleanPrimary.length > 0 && cleanPrimary.length < minLength) {
      setPrimaryError(`Vui lòng nhập tối thiểu ${minLength} ký tự.`);
      hasError = true;
    } else {
      setPrimaryError('');
    }

    if (secondaryField) {
      const secRequired = secondaryField.required !== false;
      const secMin = secondaryField.minLength ?? 3;
      if (secRequired && cleanSecondary.length === 0) {
        setSecondaryError(`Vui lòng nhập ${secondaryField.label.toLowerCase()}.`);
        hasError = true;
      } else if (cleanSecondary.length > 0 && cleanSecondary.length < secMin) {
        setSecondaryError(`Vui lòng nhập tối thiểu ${secMin} ký tự.`);
        hasError = true;
      } else {
        setSecondaryError('');
      }
    }

    if (hasError) return;

    await onConfirm({
      primary: cleanPrimary,
      ...(secondaryField ? { secondary: cleanSecondary } : {}),
    });
  };

  const inputBaseClass =
    'w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 outline-none transition';

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!isLoading) onClose();
      }}
      title={title}
      description={description}
      maxWidth="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isLoading}>
            {cancelLabel}
          </Button>
          <Button
            variant={confirmVariant}
            onClick={() => void handleSubmit()}
            isLoading={isLoading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <FormField
          label={fieldLabel}
          htmlFor={primaryId}
          required={required}
          error={primaryError}
          errorId={primaryErrId}
          hint={
            required && minLength > 0
              ? `Tối thiểu ${minLength} ký tự${maxLength ? ` · tối đa ${maxLength} ký tự` : ''}.`
              : undefined
          }
        >
          {multiline ? (
            <textarea
              id={primaryId}
              rows={3}
              value={primary}
              maxLength={maxLength}
              disabled={isLoading}
              aria-invalid={Boolean(primaryError)}
              aria-describedby={primaryError ? primaryErrId : undefined}
              placeholder={fieldPlaceholder}
              onChange={(e) => {
                setPrimary(e.target.value);
                if (primaryError) setPrimaryError('');
              }}
              className={`${inputBaseClass} min-h-[88px] resize-y ${
                primaryError ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20' : ''
              }`}
            />
          ) : (
            <input
              id={primaryId}
              type="text"
              value={primary}
              maxLength={maxLength}
              disabled={isLoading}
              aria-invalid={Boolean(primaryError)}
              aria-describedby={primaryError ? primaryErrId : undefined}
              placeholder={fieldPlaceholder}
              onChange={(e) => {
                setPrimary(e.target.value);
                if (primaryError) setPrimaryError('');
              }}
              className={`${inputBaseClass} min-h-[44px] ${
                primaryError ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20' : ''
              }`}
            />
          )}
        </FormField>

        {secondaryField && (
          <FormField
            label={secondaryField.label}
            htmlFor={secondaryId}
            required={secondaryField.required !== false}
            error={secondaryError}
            errorId={secondaryErrId}
            hint={
              secondaryField.required !== false && (secondaryField.minLength ?? 3) > 0
                ? `Tối thiểu ${secondaryField.minLength ?? 3} ký tự.`
                : undefined
            }
          >
            {secondaryField.multiline !== false ? (
              <textarea
                id={secondaryId}
                rows={3}
                value={secondary}
                maxLength={secondaryField.maxLength ?? 500}
                disabled={isLoading}
                aria-invalid={Boolean(secondaryError)}
                aria-describedby={secondaryError ? secondaryErrId : undefined}
                placeholder={secondaryField.placeholder || 'Nhập thông tin...'}
                onChange={(e) => {
                  setSecondary(e.target.value);
                  if (secondaryError) setSecondaryError('');
                }}
                className={`${inputBaseClass} min-h-[88px] resize-y ${
                  secondaryError ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20' : ''
                }`}
              />
            ) : (
              <input
                id={secondaryId}
                type="text"
                value={secondary}
                maxLength={secondaryField.maxLength ?? 500}
                disabled={isLoading}
                aria-invalid={Boolean(secondaryError)}
                aria-describedby={secondaryError ? secondaryErrId : undefined}
                placeholder={secondaryField.placeholder || 'Nhập thông tin...'}
                onChange={(e) => {
                  setSecondary(e.target.value);
                  if (secondaryError) setSecondaryError('');
                }}
                className={`${inputBaseClass} min-h-[44px] ${
                  secondaryError ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500/20' : ''
                }`}
              />
            )}
          </FormField>
        )}
      </form>
    </Modal>
  );
};

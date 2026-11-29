import React, { useState, useEffect, useRef } from "react";
import ReactDOM from "react-dom";
import "bootstrap-icons/font/bootstrap-icons.css";

interface MakeOptionModalProps {
  visible: boolean;
  onClose: () => void;
  /** Called with the typed option list when the dropdown cell is created. */
  onCreate: (options: string[] | null, applyBelow: boolean) => void;
  initialOptions?: string[];
}

const MakeOptionModal = ({ visible, onClose, onCreate, initialOptions = [] }: MakeOptionModalProps) => {
  const [options, setOptions] = useState(
    initialOptions.length > 0 ? initialOptions : [""]
  );
  const [error, setError] = useState("");
  const [applyToVerticalBelow, setApplyToVerticalBelow] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Focus the first input on open
  useEffect(() => {
    if (visible && containerRef.current) {
      const firstInput = containerRef.current.querySelector(
        ".option-input-field"
      );
      if (firstInput) {
        (firstInput as HTMLElement).focus();
      }
      setOptions(initialOptions.length > 0 ? initialOptions : [""]);
      setError("");
      setApplyToVerticalBelow(false);
    }
  }, [visible, initialOptions]);

  if (!visible) return null;

  const handleAddOption = () => {
    setOptions([...options, ""]);
    setError("");
  };

  const handleRemoveOption = (index: number) => {
    if (options.length === 1) return;
    const newOptions = options.filter((_, idx) => idx !== index);
    setOptions(newOptions);
  };

  const handleOptionChange = (index: number, value: string) => {
    const newOptions = [...options];
    newOptions[index] = value;
    setOptions(newOptions);
    setError("");
  };

  const handleSave = (e: React.SyntheticEvent) => {
    e.preventDefault();
    const filtered = options.map((opt) => opt.trim()).filter(Boolean);
    if (filtered.length === 0) {
      setError("Please provide at least one valid option.");
      return;
    }
    onCreate(filtered, applyToVerticalBelow);
    onClose();
  };

  const handleDeleteDropdown = () => {
    onCreate(null, applyToVerticalBelow);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key === "Enter") {
      e.preventDefault();
      // If we are on the last field, create a new one, otherwise focus next
      if (index === options.length - 1) {
        handleAddOption();
        setTimeout(() => {
          if (containerRef.current) {
            const inputs = containerRef.current.querySelectorAll(".option-input-field");
            const nextInput = inputs[inputs.length - 1];
            if (nextInput) (nextInput as HTMLElement).focus();
          }
        }, 50);
      } else {
        if (containerRef.current) {
          const inputs = containerRef.current.querySelectorAll(".option-input-field");
          if (inputs[index + 1]) (inputs[index + 1] as HTMLElement).focus();
        }
      }
    }
  };

  return ReactDOM.createPortal(
    <div className="make-option-overlay" onClick={onClose}>
      <div
        ref={containerRef}
        className="make-option-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <div className="make-option-header">
          <h5 id="modal-title" className="make-option-title">
            {initialOptions.length > 0 ? "Update Dropdown Options" : "Convert Cell to Dropdown"}
          </h5>
          <button type="button" className="close-x-btn" onClick={onClose} aria-label="Close">
            &times;
          </button>
        </div>

        <form onSubmit={handleSave}>
          <div className="make-option-body">
            {error && (
              <div className="error-alert">
                <i className="bi bi-exclamation-triangle-fill"></i>
                <span>{error}</span>
              </div>
            )}

            <div className="options-scroll-container">
              {options.map((option, idx) => (
                <div key={idx} className="option-row">
                  <input
                    type="text"
                    className="option-input-field"
                    value={option}
                    placeholder={`Option ${idx + 1}`}
                    onChange={(e) => handleOptionChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(e, idx)}
                  />
                  <button
                    type="button"
                    className="trash-btn"
                    disabled={options.length === 1}
                    onClick={() => handleRemoveOption(idx)}
                    aria-label={`Remove option ${idx + 1}`}
                  >
                    <i className="bi bi-trash3"></i>
                  </button>
                </div>
              ))}
            </div>

            <button
              type="button"
              className="add-option-btn"
              onClick={handleAddOption}
            >
              + Add Option
            </button>

            <label className="vertical-fill-option">
              <input
                type="checkbox"
                checked={applyToVerticalBelow}
                onChange={(e) => setApplyToVerticalBelow(e.target.checked)}
              />
              <span>Use this option in all vertical cells below</span>
            </label>
          </div>

          <div className="make-option-footer">
            {initialOptions.length > 0 && (
              <button type="button" className="delete-dropdown-btn" onClick={handleDeleteDropdown}>
                Remove Dropdown
              </button>
            )}
            <button type="button" className="cancel-btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="create-btn">
              {initialOptions.length > 0 ? "Update Menu" : "Create Menu"}
            </button>
          </div>
        </form>
      </div>
      <style>{`
        .make-option-overlay {
          position: fixed;
          top: 0;
          left: 0;
          width: 100%;
          height: 100%;
          background: rgba(15, 23, 42, 0.3);
          backdrop-filter: blur(4px);
          -webkit-backdrop-filter: blur(4px);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 10100;
        }

        .make-option-card {
          background: #ffffff;
          border-radius: 12px;
          box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.05), 0 8px 10px -6px rgba(0, 0, 0, 0.05);
          width: 100%;
          max-width: 440px;
          padding: 24px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        }

        .make-option-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 20px;
        }

        .make-option-title {
          margin: 0;
          font-size: 1.15rem;
          font-weight: 600;
          color: #1e293b;
        }

        .close-x-btn {
          background: none;
          border: none;
          font-size: 1.25rem;
          line-height: 1;
          color: #64748b;
          cursor: pointer;
          padding: 4px 8px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .close-x-btn:hover {
          background-color: #f8fafc;
        }

        .error-alert {
          display: flex;
          align-items: center;
          gap: 10px;
          background: #fef2f2;
          border: 1px solid #fecaca;
          border-radius: 8px;
          padding: 10px 14px;
          margin-bottom: 16px;
          color: #b91c1c;
          font-size: 13px;
        }

        .options-scroll-container {
          max-height: 160px;
          overflow-y: auto;
          margin-bottom: 16px;
          display: flex;
          flex-direction: column;
          gap: 10px;
          padding-right: 4px;
        }

        .option-row {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .option-input-field {
          flex: 1;
          padding: 10px 14px;
          border: 1px solid #e2e8f0;
          border-radius: 8px;
          font-family: inherit;
          font-size: 0.95rem;
          color: #1e293b;
          outline: none;
        }

        .option-input-field:focus {
          border-color: #2563eb;
        }

        .trash-btn {
          background: none;
          border: none;
          cursor: pointer;
          padding: 8px;
          border-radius: 8px;
          color: #64748b;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .trash-btn:hover:not(:disabled) {
          background-color: #fef2f2;
          color: #ef4444;
        }

        .trash-btn:disabled {
          color: #cbd5e1;
          cursor: not-allowed;
        }

        .add-option-btn {
          width: 100%;
          padding: 12px;
          background: #ffffff;
          border: 1px dashed #e2e8f0;
          border-radius: 8px;
          color: #2563eb;
          font-family: inherit;
          font-weight: 500;
          font-size: 0.9rem;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          margin-bottom: 20px;
        }

        .add-option-btn:hover {
          border-color: #2563eb;
          background-color: #eff6ff;
        }

        .vertical-fill-option {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 12px;
          background-color: #f8fafc;
          border-radius: 8px;
          margin-bottom: 24px;
          cursor: pointer;
          font-size: 0.9rem;
          color: #1e293b;
          user-select: none;
        }

        .vertical-fill-option input {
          width: 16px;
          height: 16px;
          accent-color: #2563eb;
          cursor: pointer;
        }

        .make-option-footer {
          display: flex;
          justify-content: flex-end;
          gap: 12px;
        }

        .cancel-btn,
        .create-btn,
        .delete-dropdown-btn {
          padding: 10px 20px;
          border-radius: 8px;
          font-family: inherit;
          font-size: 0.9rem;
          font-weight: 500;
          cursor: pointer;
          transition: all 0.15s ease;
        }

        .cancel-btn {
          background-color: #f8fafc;
          color: #1e293b;
          border: 1px solid #e2e8f0;
        }

        .cancel-btn:hover {
          background-color: #e2e8f0;
        }

        .create-btn {
          background-color: #2563eb;
          color: #ffffff;
          border: none;
        }

        .create-btn:hover {
          background-color: #1d4ed8;
        }

        .delete-dropdown-btn {
          margin-right: auto;
          background: #ffffff;
          border: 1px solid #ef4444;
          color: #ef4444;
        }

        .delete-dropdown-btn:hover {
          background-color: #fef2f2;
        }
      `}</style>
    </div>,
    document.body
  );
};

export default MakeOptionModal;

// utils/alerts.ts
import Swal from 'sweetalert2';
import withReactContent from 'sweetalert2-react-content';
import type { SweetAlertIcon, SweetAlertInput, SweetAlertOptions } from 'sweetalert2';

const MySwal = withReactContent(Swal);

/**
 * Success Alert
 * @param {string} title - Alert title
 * @param {string} text - Alert content text
 * @param {object} options - Additional SweetAlert2 options
 */
export const successAlert = (title: string = 'Success!', text: string = 'Operation completed successfully', options: SweetAlertOptions = {}) => {
  return MySwal.fire({
    title,
    text,
    icon: 'success',
    confirmButtonColor: '#3085d6',
    ...options
  });
};

/**
 * Error Alert
 * @param {string} title - Alert title
 * @param {string} text - Alert content text
 * @param {object} options - Additional SweetAlert2 options
 */
export const errorAlert = (title: string = 'Error!', text: string = 'Something went wrong', options: SweetAlertOptions = {}) => {
  return MySwal.fire({
    title,
    text,
    icon: 'error',
    confirmButtonColor: '#d33',
    ...options
  });
};

/**
 * Warning Alert
 * @param {string} title - Alert title
 * @param {string} text - Alert content text
 * @param {object} options - Additional SweetAlert2 options
 */
export const warningAlert = (title: string = 'Warning!', text: string = 'Are you sure you want to continue?', options: SweetAlertOptions = {}) => {
  return MySwal.fire({
    title,
    text,
    icon: 'warning',
    confirmButtonColor: '#ffc107',
    ...options
  });
};

/**
 * Confirmation Dialog
 * @param {string} title - Alert title
 * @param {string} text - Alert content text
 * @param {string} confirmText - Confirm button text
 * @param {string} cancelText - Cancel button text
 * @param {object} options - Additional SweetAlert2 options
 */
export const confirmAlert = (
  title: string = 'Are you sure?',
  text: string = "You won't be able to revert this!",
  confirmText: string = 'Yes, proceed',
  cancelText: string = 'Cancel',
  options: SweetAlertOptions = {}
) => {
  return MySwal.fire({
    title,
    text,
    icon: 'question',
    showCancelButton: true,
    confirmButtonColor: '#3085d6',
    cancelButtonColor: '#d33',
    confirmButtonText: confirmText,
    cancelButtonText: cancelText,
    ...options
  });
};

/**
 * Toast Notification
 * @param {string} title - Toast title
 * @param {string} icon - 'success', 'error', 'warning', 'info', 'question'
 * @param {object} options - Additional SweetAlert2 options
 */
export const toastAlert = (title: string, icon: SweetAlertIcon = 'success', options: SweetAlertOptions = {}) => {
  return MySwal.fire({
    title,
    icon,
    toast: true,
    position: 'top-end',
    showConfirmButton: false,
    timer: 3000,
    timerProgressBar: true,
    ...options
  });
};

/**
 * Form Input Alert
 * @param {string} title - Alert title
 * @param {string} inputType - Input type (text, email, password, etc.)
 * @param {string} inputPlaceholder - Input placeholder text
 * @param {object} options - Additional SweetAlert2 options
 */
export const inputAlert = (
  title: string = 'Enter your information',
  inputType: SweetAlertInput = 'text',
  inputPlaceholder: string = 'Type here...',
  options: SweetAlertOptions = {}
) => {
  return MySwal.fire({
    title,
    input: inputType,
    inputPlaceholder,
    showCancelButton: true,
    confirmButtonColor: '#3085d6',
    cancelButtonColor: '#d33',
    ...options
  });
};

const alerts = {
  successAlert,
  errorAlert,
  warningAlert,
  confirmAlert,
  toastAlert,
  inputAlert
};

export default alerts;
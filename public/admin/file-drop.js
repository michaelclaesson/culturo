// A field where files can be chosen, or dropped on the box around it.
export function acceptFiles(box, field, onFiles) {
  field.onchange = () => { if (field.files.length) onFiles([...field.files]); };
  for (const name of ['dragenter', 'dragover']) box.addEventListener(name, event => { event.preventDefault(); box.classList.add('over'); });
  for (const name of ['dragleave', 'drop']) box.addEventListener(name, () => box.classList.remove('over'));
  box.addEventListener('drop', event => {
    event.preventDefault();
    if (event.dataTransfer.files.length) onFiles([...event.dataTransfer.files]);
  });
}

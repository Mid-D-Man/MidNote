<script lang="ts">
  // "Dictionary" in the note Actions sheet: type a word (or open it with a word selected in the note) and read its meanings,
  // synonyms and opposites. Everything is read from the app's own files (utils/dictionary.ts), so it works without a connection.
  // The sheet only holds the look-up; the look-up itself is DictionaryLookup, which starts fresh each time the sheet opens.
  import Sheet from "$lib/components/ui/Sheet/Sheet.svelte";
  import DictionaryLookup from "$lib/components/notes/DictionarySheet/DictionaryLookup.svelte";

  let { open = $bindable(false), selectedText = "" }: { open?: boolean; selectedText?: string } = $props();
</script>

<Sheet bind:open side="bottom" title="Dictionary">
  <DictionaryLookup {selectedText} />
</Sheet>

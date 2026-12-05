import { Module } from '@nestjs/common';
import { suggestionLlmClientProvider } from './suggestion-llm-client.factory';

/**
 * The one instance of the suggestions' LLM client, shared by the import suggestions (#1174) and
 * the supplement suggestions (#1381), so its factory runs, and logs which provider it chose, once.
 */
@Module({
  providers: [suggestionLlmClientProvider],
  exports: [suggestionLlmClientProvider],
})
export class SuggestionLlmClientModule {}

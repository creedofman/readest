import { Metadata, MetadataResult, SearchRequest } from '@/services/metadata/types';
import { getAPIBaseUrl } from '@/services/environment';
import { fetchWithAuth } from '@/utils/fetch';

interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: string;
  responseTime?: number;
}

const API_ENDPOINT = getAPIBaseUrl() + '/metadata/search';

export const searchMetadata = async (request: SearchRequest): Promise<MetadataResult[]> => {
  const response = await fetchWithAuth(API_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
  });

  const result: ApiResponse<MetadataResult[]> = await response.json();

  if (!result.success) {
    throw new Error(result.error || 'Search failed');
  }

  return result.data || [];
};

export const extractMetadataWithLLM = async (text: string): Promise<Metadata> => {
  const response = await fetchWithAuth(getAPIBaseUrl() + '/metadata/extract-llm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  const result: { success: boolean; metadata?: Metadata; error?: string } = await response.json();
  if (!result.success || !result.metadata) {
    throw new Error(result.error || 'LLM metadata extraction failed');
  }
  return result.metadata;
};

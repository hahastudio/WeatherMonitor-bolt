import type { HttpOptions } from '@google/genai';
import { Platform } from 'react-native';

export class GeminiDnsError extends Error {
  constructor() {
    super('Gemini DNS lookup failed');
  }
}

function networkError(message: string) {
  // RN exposes the native exception in responseText. Never log it verbatim.
  if (
    /UnknownHostException|unable to resolve host|failed to get dns|no address associated with hostname|getaddrinfo/i.test(
      message,
    )
  ) {
    return new GeminiDnsError();
  }
  // OkHttp's call deadline can surface as onerror("timeout") on Android.
  if (/timeout|timed out/i.test(message))
    return new Error('Gemini request timed out');
  return new Error('Gemini network request failed');
}

// The SDK sends a JSON string to generateContent. On Android, RN timers (including
// the SDK's abort timer) pause with the Activity, even during a JobScheduler job.
// XHR delivers completion directly and passes its timeout to OkHttp.callTimeout.
export function summaryHttpOptions(deadline: number): HttpOptions {
  if (Platform.OS !== 'android') {
    return { timeout: Math.max(1, deadline - Date.now()) };
  }

  return {
    fetch: (url, init) =>
      new Promise<Response>((resolve, reject) => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error('Gemini request timed out');
        const signal = init?.signal;
        if (signal?.aborted) throw new Error('Gemini request cancelled');
        if (typeof url !== 'string' || typeof init?.body !== 'string') {
          throw new Error('Expected a Gemini JSON request');
        }

        const xhr = new XMLHttpRequest();
        const abort = () => xhr.abort();
        xhr.open(init.method ?? 'POST', url);
        xhr.timeout = remaining;
        new Headers(init.headers).forEach((value, key) =>
          xhr.setRequestHeader(key, value),
        );
        xhr.onload = () => {
          try {
            const contentType = xhr.getResponseHeader('content-type');
            resolve(
              new Response(xhr.responseText, {
                status: xhr.status,
                headers: contentType ? { 'content-type': contentType } : {},
              }),
            );
          } catch (error) {
            reject(error);
          }
        };
        xhr.onerror = () => reject(networkError(xhr.responseText));
        xhr.ontimeout = () => reject(new Error('Gemini request timed out'));
        xhr.onabort = () => reject(new Error('Gemini request cancelled'));
        xhr.onloadend = () => signal?.removeEventListener('abort', abort);
        signal?.addEventListener('abort', abort);
        xhr.send(init.body);
      }),
  };
}

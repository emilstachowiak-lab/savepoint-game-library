// Error codes are shared with API clients. Keep both translations under
// the same code so the UI can switch languages after a request has failed.
export const messages = {
  "collection_bulk_delete_invalid": {
    "pl": "Zaznacz co najmniej jedną grę i potwierdź usunięcie.",
    "en": "Select at least one game and confirm deletion."
  },
  "collection_bulk_invalid": {
    "pl": "Zaznacz co najmniej jedną grę i potwierdź poprawne zmiany.",
    "en": "Select at least one game and confirm valid changes."
  },
  "collection_undo_invalid": {
    "pl": "Nie można odczytać potwierdzenia cofnięcia.",
    "en": "The undo confirmation could not be read."
  },
  "collection_undo_stale": {
    "pl": "Czas na cofnięcie minął albo jeden z wpisów został już zmieniony.",
    "en": "The undo period ended or one of the entries has since changed."
  },
  "collection_cover_cleanup_busy": {
    "pl": "Trwa porządkowanie tej okładki. Spróbuj ponownie za chwilę.",
    "en": "This cover is being cleaned up. Try again in a moment."
  },
  "ai_not_configured": {
    "pl": "Funkcja Dodaj Gry AI jest niedostępna bez klucza Gemini API.",
    "en": "Add Games AI is unavailable without a Gemini API key."
  },
  "ai_duplicates_not_configured": {
    "pl": "Ocena podobnych par wymaga konfiguracji Gemini API.",
    "en": "Reviewing similar pairs requires a configured Gemini API key."
  },
  "ai_duplicates_invalid": {
    "pl": "Sprawdź parę oraz wybór wpisu i okładki przed potwierdzeniem.",
    "en": "Check the pair, selected entry and cover before confirming."
  },
  "ai_duplicates_stale": {
    "pl": "Wpisy się zmieniły lub podgląd wygasł. Uruchom ponownie wyszukiwanie powtórzeń.",
    "en": "The entries changed or the review expired. Run duplicate detection again."
  },
  "ai_duplicates_merge_too_large": {
    "pl": "Połączona lista platform przekracza limit. Uporządkuj platformy w edycji gier i sprawdź powtórzenia ponownie.",
    "en": "The combined platform list exceeds the limit. Edit the platform lists and scan for duplicates again."
  },
  "ai_invalid_cover_search": {
    "pl": "Podaj poprawny tytuł gry i wybierz przynajmniej jedną platformę.",
    "en": "Enter a valid game title and select at least one platform."
  },
  "ai_cover_search_unavailable": {
    "pl": "Wyszukiwanie okładek jest chwilowo niedostępne.",
    "en": "Cover search is temporarily unavailable."
  },
  "ai_cover_search_rate_limited": {
    "pl": "Osiągnięto limit wyszukiwania okładek. Spróbuj ponownie później.",
    "en": "The cover search limit has been reached. Try again later."
  },
  "ai_session_expired": {
    "pl": "Sesja wygasła. Zaloguj się ponownie przed użyciem AI.",
    "en": "Your session expired. Sign in again before using AI."
  },
  "ai_invalid_upload": {
    "pl": "Nieprawidłowe dane zdjęcia. Wybierz je ponownie.",
    "en": "Invalid photo data. Choose the photo again."
  },
  "ai_image_too_large": {
    "pl": "Zdjęcie przekracza dozwolony rozmiar. Wybierz mniejsze zdjęcie.",
    "en": "The photo exceeds the size limit. Choose a smaller photo."
  },
  "ai_image_invalid": {
    "pl": "Nie udało się odczytać zdjęcia. Wybierz poprawny obraz.",
    "en": "Could not read the photo. Choose a valid image."
  },
  "ai_upload_limit": {
    "pl": "Za dużo jednoczesnych zdjęć. Spróbuj ponownie za chwilę.",
    "en": "Too many simultaneous photos. Try again shortly."
  },
  "ai_upload_unavailable": {
    "pl": "Zdjęcie wygasło lub jest niedostępne. Wybierz je ponownie.",
    "en": "The photo expired or is unavailable. Choose it again."
  },
  "ai_upload_expired": {
    "pl": "Przesyłanie zdjęcia wygasło. Wybierz „Rozpoznaj gry”, aby przesłać zdjęcie ponownie.",
    "en": "The photo upload expired. Select “Identify games” to upload it again."
  },
  "ai_upload_busy": {
    "pl": "Trwa przetwarzanie innego zdjęcia. Spróbuj ponownie za chwilę.",
    "en": "Another photo is being processed. Try again shortly."
  },
  "ai_upload_incomplete": {
    "pl": "Nie przesłano całego zdjęcia. Wybierz je i spróbuj ponownie.",
    "en": "The photo upload is incomplete. Choose it and try again."
  },
  "ai_rate_limited": {
    "pl": "Osiągnięto limit rozpoznań AI. Spróbuj ponownie później.",
    "en": "The AI recognition limit has been reached. Try again later."
  },
  "ai_service_unavailable": {
    "pl": "Rozpoznawanie AI jest chwilowo niedostępne. Spróbuj ponownie później.",
    "en": "AI recognition is temporarily unavailable. Try again later."
  },
  "ai_response_invalid": {
    "pl": "AI nie zwróciło poprawnej listy gier. Spróbuj użyć wyraźniejszego zdjęcia.",
    "en": "AI did not return a valid game list. Try a clearer photo."
  },
  "ai_refused": {
    "pl": "Nie udało się rozpoznać gier na tym zdjęciu. Wybierz inne zdjęcie.",
    "en": "Could not identify games in this photo. Choose another photo."
  },
  "ai_confirmation_required": {
    "pl": "Potwierdź poprawność wybranych gier przed ich dodaniem.",
    "en": "Confirm that the selected games are correct before adding them."
  },
  "ai_invalid_batch": {
    "pl": "Sprawdź dane wybranych gier. Jednocześnie można dodać od 1 do 32 gier.",
    "en": "Check the selected game details. You can add between 1 and 32 games at a time."
  },
  "ai_batch_conflict": {
    "pl": "Dane zapisu są w konflikcie z kolekcją. Odśwież stronę i sprawdź zapisane gry.",
    "en": "The save conflicts with your collection. Reload and check your saved games."
  },
  "authentication_required": {
    "pl": "Zaloguj się.",
    "en": "Log in."
  },
  "captcha_configuration_incomplete": {
    "pl": "Niepełna konfiguracja weryfikacji CAPTCHA.",
    "en": "CAPTCHA configuration is incomplete."
  },
  "captcha_unavailable": {
    "pl": "Weryfikacja CAPTCHA jest chwilowo niedostępna.",
    "en": "CAPTCHA verification is temporarily unavailable."
  },
  "captcha_verification_failed": {
    "pl": "Automatyczna weryfikacja nie powiodła się. Spróbuj ponownie.",
    "en": "Automatic verification failed. Try again."
  },
  "configuration_incomplete": {
    "pl": "Niepełna konfiguracja serwera.",
    "en": "Server configuration is incomplete."
  },
  "configuration_missing": {
    "pl": "Brak konfiguracji serwera.",
    "en": "Server configuration is missing."
  },
  "cover_backup_unavailable": {
    "pl": "Kopia okładki nie jest jeszcze dostępna.",
    "en": "The cover backup is not available yet."
  },
  "cover_source_not_allowed": {
    "pl": "To źródło okładki nie jest obsługiwane.",
    "en": "This cover source is not supported."
  },
  "cover_source_rate_limited": {
    "pl": "Zbyt wiele okładek naraz. Spróbuj ponownie za chwilę.",
    "en": "Too many cover requests. Try again shortly."
  },
  "cover_source_unavailable": {
    "pl": "Nie udało się pobrać okładki.",
    "en": "The cover could not be loaded."
  },
  "cover_not_found": {
    "pl": "Nie znaleziono okładki.",
    "en": "Cover not found."
  },
  "failed_logins_rate_limited": {
    "pl": "Za dużo nieudanych logowań. Odczekaj przed kolejną próbą.",
    "en": "Too many failed login attempts. Wait before trying again."
  },
  "failed_verifications_rate_limited": {
    "pl": "Za dużo nieudanych weryfikacji. Odczekaj przed kolejną próbą.",
    "en": "Too many failed verification attempts. Wait before trying again."
  },
  "game_data_missing": {
    "pl": "Brak danych gry.",
    "en": "Game data is missing."
  },
  "game_title_and_platform_required": {
    "pl": "Tytuł i konsola są wymagane.",
    "en": "A title and platform are required."
  },
  "https_required": {
    "pl": "Logowanie wymaga bezpiecznego połączenia HTTPS.",
    "en": "Logging in requires a secure HTTPS connection."
  },
  "invalid_app_account_configuration": {
    "pl": "Nieprawidłowa konfiguracja konta aplikacji.",
    "en": "Invalid application account configuration."
  },
  "invalid_cover_list": {
    "pl": "Nieprawidłowa lista okładek.",
    "en": "Invalid list of covers."
  },
  "invalid_credentials": {
    "pl": "Nieprawidłowa nazwa użytkownika lub hasło.",
    "en": "Incorrect username or password."
  },
  "invalid_game_collection": {
    "pl": "Nieprawidłowa kolekcja gier.",
    "en": "Invalid game collection."
  },
  "invalid_game_data": {
    "pl": "Nieprawidłowe dane gry.",
    "en": "Invalid game data."
  },
  "invalid_request_data": {
    "pl": "Nieprawidłowe dane żądania.",
    "en": "Invalid request data."
  },
  "invalid_session_request": {
    "pl": "Nieprawidłowe żądanie sesji.",
    "en": "Invalid session request."
  },
  "json_required": {
    "pl": "Żądanie musi zawierać dane JSON.",
    "en": "The request must contain JSON data."
  },
  "login_requests_rate_limited": {
    "pl": "Za dużo żądań logowania. Odczekaj przed kolejną próbą.",
    "en": "Too many login requests. Wait before trying again."
  },
  "method_not_allowed": {
    "pl": "Niedozwolona metoda żądania.",
    "en": "Request method not allowed."
  },
  "origin_not_allowed": {
    "pl": "Żądanie pochodzi z niedozwolonej strony.",
    "en": "The request came from an unauthorized origin."
  },
  "rate_limited": {
    "pl": "Za dużo prób. Odczekaj przed kolejną próbą.",
    "en": "Too many attempts. Wait before trying again."
  },
  "request_too_large": {
    "pl": "Żądanie jest zbyt duże.",
    "en": "The request is too large."
  },
  "server_error": {
    "pl": "Wystąpił błąd serwera. Spróbuj ponownie później.",
    "en": "A server error occurred. Try again later."
  },
  "database_unavailable": {
    "pl": "Baza danych jest chwilowo niedostępna. Spróbuj ponownie później.",
    "en": "The database is temporarily unavailable. Try again later."
  },
  "session_unavailable": {
    "pl": "Nie można zapisać sesji. Odśwież stronę i spróbuj ponownie.",
    "en": "The session could not be saved. Refresh the page and try again."
  },
  "collection_conflict": {
    "pl": "Wpis zmienił się od otwarcia. Odśwież kolekcję i spróbuj ponownie.",
    "en": "This entry has changed. Refresh the collection and try again."
  },
  "collection_changed": {
    "pl": "Kolekcja zmieniła się w trakcie operacji. Odśwież ją i spróbuj ponownie.",
    "en": "The collection changed during the operation. Refresh it and try again."
  },
  "collection_refresh_required": {
    "pl": "Kolekcja jest za duża do odczytu przez tę wersję aplikacji. Odśwież stronę.",
    "en": "The collection is too large for this version of the app to load. Refresh the page."
  },
  "collection_import_too_large": {
    "pl": "Kopia przekracza limit 10 000 wpisów lub 32 MiB zapisanych danych.",
    "en": "The backup exceeds the limit of 10,000 entries or 32 MiB of stored data."
  },
  "collection_invalid_page": {
    "pl": "Nieprawidłowa strona kolekcji.",
    "en": "Invalid collection page."
  },
  "collection_import_conflict": {
    "pl": "Import zawiera powtórzony identyfikator lub wpis o identyfikatorze używanym już przez inną grę.",
    "en": "The import contains a repeated ID or an ID already used by a different game."
  },
  "collection_upload_invalid": {
    "pl": "Przesłany fragment kopii kolekcji jest nieprawidłowy.",
    "en": "The uploaded collection chunk is invalid."
  },
  "collection_upload_missing": {
    "pl": "Przesyłanie kopii kolekcji wygasło. Wybierz plik ponownie.",
    "en": "The collection upload expired. Select the file again."
  },
  "collection_upload_busy": {
    "pl": "Inna kopia kolekcji jest właśnie przesyłana. Spróbuj ponownie za chwilę.",
    "en": "Another collection backup is being uploaded. Try again shortly."
  },
  "collection_upload_offset": {
    "pl": "Brakuje fragmentu kopii kolekcji. Prześlij plik ponownie.",
    "en": "A collection backup chunk is missing. Upload the file again."
  },
  "collection_upload_uncertain": {
    "pl": "Nie można potwierdzić wyniku przywracania. Odśwież kolekcję przed ponownym przesłaniem pliku.",
    "en": "The restore result could not be confirmed. Refresh the collection before uploading the file again."
  },
  "ai_duplicates_response_invalid": {
    "pl": "Gemini zwrócił nieprawidłowy wynik wyszukiwania powtórzeń. Spróbuj ponownie.",
    "en": "Gemini returned an invalid duplicate scan result. Try again."
  },
  "ai_duplicates_refused": {
    "pl": "Gemini odrzucił żądanie wyszukania powtórzeń.",
    "en": "Gemini declined the duplicate scan request."
  },
  "ai_duplicates_scan_changed": {
    "pl": "Kolekcja zmieniła się podczas sprawdzania. Uruchom wyszukiwanie ponownie.",
    "en": "The collection changed during the scan. Run the scan again."
  },
  "ai_duplicates_invalid_scan": {
    "pl": "Nie udało się sprawdzić listy par. Odśwież stronę i uruchom wyszukiwanie ponownie.",
    "en": "Could not verify the list of pairs. Reload and run the scan again."
  },
  "ai_duplicates_refresh_required": {
    "pl": "Odśwież stronę, aby użyć nowej wersji wyszukiwania powtórzeń.",
    "en": "Reload the page to use the current duplicate scanner."
  },
  "ai_provider_rate_limited": {
    "pl": "Osiągnięto limit Gemini. Spróbuj ponownie później.",
    "en": "The Gemini request limit was reached. Try again later."
  },
  "ai_provider_timeout": {
    "pl": "Gemini nie odpowiedział na czas. Spróbuj ponownie.",
    "en": "Gemini took too long to respond. Try again."
  },
  "session_checks_rate_limited": {
    "pl": "Za dużo kontroli sesji. Odczekaj chwilę i ponów próbę.",
    "en": "Too many session checks. Wait a moment and try again."
  },
  "unknown_action": {
    "pl": "Nieznana operacja.",
    "en": "Unknown operation."
  }
};

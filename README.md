# Tablica zleceń

Aplikacja laboratoryjna z kontraktem Solidity. Zleceniodawca tworzy szkic zadania, zapisuje pojedynczo od 1 do 20 podpunktów i aktywuje zadanie, wpłacając sumę wynagrodzeń. Zleceniobiorca zgłasza wykonanie, a zleceniodawca zatwierdza zgłoszenie albo zwraca je do poprawy. Każda akceptacja nalicza wynagrodzenie, które zleceniobiorca może wypłacić z kontraktu niezależnie od pozostałych podpunktów.

## Uruchomienie

Zainstaluj Node.js 22 lub nowszy i otwórz terminal w katalogu projektu. W PowerShell używaj komend `npm.cmd`, jeśli wykonywanie skryptów `npm.ps1` jest wyłączone.

```sh
npm install
```

1. W pierwszym terminalu uruchom `npm run chain` i zostaw go otwartego. Ganache nasłuchuje lokalnie na porcie 8545.
2. W drugim terminalu uruchom `npm run deploy` i skopiuj adres kontraktu z terminala. Potem uruchom `npm run dev`.
3. Otwórz http://127.0.0.1:5173, wklej adres kontraktu i kliknij **Połącz**.
4. Jako **Konto 1** utwórz szkic zadania dla **Konta 2**. Na karcie szkicu dodaj osobno dwa podpunkty za 0,01 oraz 0,02 ETH. Kliknij **Aktywuj i wpłać 0,03 ETH**.
5. Przełącz się na **Konto 2** i zgłoś pierwszy podpunkt. Przełącz się na **Konto 1** i zaakceptuj go, albo zwróć do poprawy i powtórz zgłoszenie.
6. Jako **Konto 2** sprawdź saldo 0,01 ETH i kliknij **Wypłać**. Saldo dostępne do wypłaty spadnie do zera. Środki przypisane do drugiego podpunktu pozostaną w kontrakcie.

Interfejs korzysta z odblokowanych kont deweloperskich lokalnego Ganache. Ich środki i klucze są przeznaczone do testów. Domyślna sieć przechowuje stan w pamięci, więc po restarcie wdrożenie i zadania trzeba odtworzyć.

## Testy i kompilacja

```sh
npm test
npm run build
```

Testy w JavaScript używają wbudowanego modułu `node:test`, kompilatora Solidity 0.8.28 i osobnej instancji Ganache dla każdego przypadku. Nie wymagają uruchomionego serwera WWW ani sieci z instrukcji powyżej. Pokrywają m.in. limity, błędne wpłaty, autoryzację, przejścia stanów, częściową wypłatę, grupowanie wynagrodzeń i cofnięcie nieudanego przelewu.

- `src/TaskBoard.sol` zawiera kontrakt.
- `test/TaskBoard.test.js` zawiera automatyczne testy kontraktu.
- `scripts/compile.js` i `scripts/deploy.js` kompilują i wdrażają kontrakt.
- `index.html`, `src/main.js` i `src/style.css` tworzą interfejs tablicy.

## Założenia

Zadanie ma jednego zleceniobiorcę, ustalone podpunkty i ustalone kwoty. Akceptacja jest ręczna. Brak anulowania, terminów i arbitrażu oznacza, że bez akceptacji środki przypisane do podpunktu pozostają w kontrakcie. Wyniki testów dotyczą lokalnego środowiska. Audyt dwoma narzędziami wymagany do raportu laboratoryjnego jest osobnym etapem.

Kontrakt przechowuje zadania i podpunkty w `mapping`. Każde wywołanie `addItem` zapisuje jeden podpunkt i aktualizuje sumę wynagrodzeń. `activateTask` porównuje wpłatę z zapisaną sumą. Każdy podpunkt wymaga własnej transakcji. Po aktualizacji projektu wdróż nowy kontrakt i połącz się z jego adresem, ponieważ zmienił się interfejs funkcji.

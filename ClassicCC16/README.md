# ClassicCC16 (Native Logos Tweak)

Нативный твик для SpringBoard (iOS 27.0–27.2.x), который возвращает стиль Control Center из iOS 16 без лагов JS-моста:
- Вырезает шейдеры Liquid Glass из `CABackdropLayer.setFilters:` (`glass`, `specular`, `refract`, `displace`, `luma`).
- Перекрашивает векторные иконки `CCUICAPackageView` внутри ползунков (солнце яркости и AirPods громкости) в монохром (`white: 0.22`).
- Делает плитки, кнопки и ползунки скруглёнными квадратами (`cornerCurve = continuous`: `18 pt` плитки/кнопки, `22 pt` ползунки и их `superview`) без рамок и без обрезки углов при долгом зажатии.

## Состав
- `Tweak.x` — исходный код хуков
- `Makefile` — конфиг сборки Theos (`arm64`, `arm64e`)
- `ClassicCC16.plist` — фильтр инъекции (`com.apple.springboard`)
- `control` — метаданные пакета

## Сборка через Theos
```bash
make package
```
Готовый `.deb` (или `.dylib` из `.theos/obj/debug/ClassicCC16.dylib`) устанавливается на устройство с последующим `respring`.
> Примечание: это **нативный** твик (не JS-скрипт для `AniTime-Source`). Если на конкретной сборке iOS 27.2 фильтр Liquid Glass называется иначе, добавьте его подстроку в `CABackdropLayer setFilters:` в `Tweak.x`.

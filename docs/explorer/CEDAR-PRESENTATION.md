# Cedar CRM: сценарий показа

Старт: свежий статический сайт Cedar из `npm run demo:crm:source -- --output .demo/pages`. Откройте корень `site/` на loopback-сервере. Для проектора используйте 1280×720. Продолжительность: около 8 минут. Все данные синтетические.

Для самостоятельного просмотра нажмите **Start guided tour**. После пятого этапа нажмите **Next: order screen**, затем **Next: field impact** и **Next: trace the code**. Сравните код с аннотацией и YAML. **Finish tour** вернёт к началу. Ниже приведён расширенный сценарий для докладчика.

| Время | Действие | Что сказать и что должно быть видно | Запасной переход |
|---|---|---|---|
| 0:00–0:50 | Открыть Overview | «Схема устаревает, когда отделена от кода. Здесь мы начнём с вопроса, а затем проверим ответ по декларациям». Видны 3 репозитория, 52 сущности и 3 Journey. | Кнопка **Cedar overview** |
| 0:50–1:35 | **Architecture**, затем **Frontend** | «Это общая карта интерфейсов, сервисов и контрактов. Выбор подсвечивает ближайшие связи; исходные идентификаторы сохраняются». | `#mode=architecture` |
| 1:35–2:40 | В Frontend выбрать Order Desk, открыть Create Order Page и **Show UI preview**, выбрать Discount Preview | «Макет иллюстративный. Связи справа настоящие для этой модели: Selected Customer, Basket Store, Feature Flags, GetCustomer, EstimateDiscount». | `#mode=page&root=component:demo/order-desk&page=component:demo/create-order-page&preview=ui` |
| 2:40–4:25 | **Cedar overview → Start guided tour**. Business → Technical, шаги 2 и 3, затем шаг 8 | «Product Selector пишет, Shopping Basket читает. Они не вызывают друг друга. При подаче заказа тот же ресурс участвует в отправке CreateOrder». | `#journey=create-order&step=1&present=1&level=technical` |
| 4:25–5:10 | Перейти к **Notify and analyze**, затем к Technical шагу 17 | «Analytics и Notifier подписаны независимо. Стрелки описывают декларации подписки, не трассу доставки; SMS условен». | `#journey=create-order&step=16&present=1&level=technical` |
| 5:10–6:25 | В Overview выбрать вопрос про loyalty tier. Сменить глубину Impact | «Три объявленных чтения. Customer Results выбирает tier, но использует displayName. Недостаток сведений не равен отсутствию влияния». | `#impact=api:demo/customer-api&operation=GetCustomer&response=tier&levels=2` |
| 6:25–7:35 | **Source: Discount Preview**, затем **Open declared relation**; вернуться и сравнить Customer Results | «Функция передаёт tier в EstimateDiscount. Мы видим код, фактическую аннотацию, YAML и соответствующее ребро. Агент может предложить правку аннотации, но сборка не изобретает связи: человек сверяет декларацию с кодом на ревью». | `#source-story=discount-preview`, затем `#source-story=customer-results` |
| 7:35–8:05 | Показать три входных YAML и combined.yaml, вернуться в Overview | «Откройте свой манифест в Explorer. Cedar-материалы не переедут в ваш каталог. Эта экскурсия не наблюдает production». | Кнопка **Open manifest** |
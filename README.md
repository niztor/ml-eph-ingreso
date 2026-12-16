# Predicción del cuartil superior de ingreso con la EPH (INDEC)

Trabajo final de **Fundamentos de Aprendizaje Automático** (2026).

## Objetivo

Predecir si una persona ocupada tiene un ingreso de la ocupación principal en el **cuartil superior** de la
población ocupada. Es una clasificación binaria.

- **Datos:** Encuesta Permanente de Hogares (EPH) del INDEC, base individual del 2° trimestre de 2026.
- **Población:** personas ocupadas con ingreso declarado (`ESTADO == 1` y `P21 > 0`). Son 15.929 registros.
- **Variable objetivo:** `y = 1` si `P21` es mayor o igual al percentil 75 ponderado con `PONDIIO`, calculado
  solo con train. El umbral es $ 1.400.000.
- **Predictoras:** 18 variables de la persona y del puesto de trabajo: edad, educación, ocupación, rama,
  aglomerado, horas trabajadas, entre otras. No se usan `P21` ni `PONDIIO`.

El notebook sigue las cinco etapas del template de la cátedra:
1. Elección del dataset.
2. Tipo de datos.
3. EDA.
4. Propuesta de modelo.
5. Uso previsto.

La **versión 2** agrega una **Etapa 6 — Revisión y mejoras**, que responde a las observaciones de la
devolución:
- 6.1: si la mejora de la optimización justifica su costo de cómputo (tiempos, bootstrap pareado sobre test
  y convergencia de Optuna);
- 6.2: partición por individuo contra partición por hogar (`StratifiedGroupKFold`), con 11 semillas;
- 6.3: alcance de la generalización y pasos necesarios para confirmarla;
- 6.4: elección del umbral de clasificación (Youden, prevalencia, F1 máximo) según el costo de los errores.

Los textos de la versión 1 que cambiaron quedan tachados, con la nueva redacción a continuación.

Los experimentos se registran en **MLflow**, y la interfaz se expone con **ngrok** si hay token.

## Resultados en test (3.186 registros)

| Modelo | ROC-AUC | PR-AUC | F1 | Balanced accuracy |
|---|---|---|---|---|
| Random Forest (baseline) | 0,8688 | 0,6650 | 0,5726 | 0,7124 |
| LightGBM por defecto | 0,8874 | 0,7103 | 0,6243 | 0,7487 |
| LightGBM optimizado (Optuna, 50 trials) | 0,8920 | 0,7195 | 0,6352 | 0,7538 |

Resultados de la Etapa 6 (versión 2):
- La mejora del optimizado en ROC-AUC (+0,0046) es chica pero consistente: intervalo del 95 % del bootstrap
  pareado [0,0016; 0,0078]. La mejora en F1 con el umbral 0,5 no se distingue del azar.
- La partición por hogar baja el ROC-AUC en test unas 2 a 3 milésimas, menos que la variación entre semillas.
- Con el umbral de Youden (elegido con train), el recall del optimizado sube de 57,6 % a 85,3 % y la precisión
  baja de 70,8 % a 50,8 %.

Todos los runs, métricas y artefactos se pueden consultar en el
[visor web de MLflow](https://niztor.github.io/ml-eph-ingreso/outputs/mlflow_web/).

## Estructura del repositorio

```
data/       Datos del INDEC y dataset reducido
outputs/    Resultados de las ejecuciones
scripts/    Notebook del trabajo final
```

**`data/`**
- `usu_individual_T226.xlsx` y `usu_hogar_T226.xlsx`: bases de la EPH 2T2026.
- `EPH_usu_2_Trim_2026_xls.zip`: el zip original del INDEC.
- `eph_T226_reducido.csv`: las 26 columnas que usa el trabajo.
- PDFs del INDEC: diseño de registro, notas metodológicas y clasificadores de ocupaciones (CNO-2001) y de
  actividades (CAES-Mercosur 1.0).
- `informe_workflow_notebook.pdf`: resumen del workflow del notebook, parte por parte.

**`outputs/`**
- En la raíz: resultados de las versiones preliminares (partes 1 y 2).
- En `final/`: resultados del notebook final:
  - `dataset_procesado.parquet`, `split_indices.json`, `umbral.json` y `config_features.json`;
  - modelos LightGBM (`*.joblib`) y trials de Optuna;
  - métricas (`metricas_*.json`);
  - `mlflow/`: base de MLflow (`mlflow.db`) con los 58 runs de la versión 2 y sus artefactos.
- En `mlflow_web/`: visor web estático de los runs de MLflow (ver más abajo).

**`scripts/`:**
- `tp_final_eph_v2.ipynb`: el notebook final revisado (versión 2, con la Etapa 6), ejecutado y con salidas.
- `tp_final_eph_v1.ipynb`: la versión 1, tal como se entregó.

## Cómo ejecutarlo

1. Instalar las dependencias (Python 3.12):
   ```
   pip install pandas numpy "scikit-learn>=1.4" matplotlib seaborn pyarrow joblib gdown openpyxl lightgbm optuna mlflow pyngrok requests
   ```
2. Abrir `scripts/tp_final_eph_v2.ipynb` desde la carpeta `scripts/`. El notebook lee `../data` y escribe
   en `../outputs/final`.
3. La única celda que se edita es la de configuración. Ahí se elige la fuente de datos (local, Google Drive o GitHub),
   la semilla, la cantidad de trials y las opciones de MLflow.
4. La ejecución completa tarda unos 20 minutos. La búsqueda con Optuna y la comparación de particiones de la
   sección 6.2 se llevan la mayor parte.

En Google Colab, el notebook instala las dependencias que faltan. Con `DATA_SOURCE = "github"` descarga el
Excel de este repositorio, sin subir archivos ni montar Drive. Para ver la interfaz de MLflow desde una URL
pública, guardar el token de ngrok como `NGROK_TOKEN` en Colab Secrets.

## Ver los runs de MLflow

### Visor web (sin instalar nada)

**[Abrir el visor web de MLflow](https://niztor.github.io/ml-eph-ingreso/outputs/mlflow_web/)**

Es una copia estática, de solo lectura, de todo lo que se registró en MLflow: experimentos, los 58 runs de la versión 2 (con
los 50 trials de Optuna anidados y los runs de la Etapa 6), parámetros, métricas, tags, los 3 modelos y los artefactos (figuras, CSV, JSON y
archivos del modelo). Imita la interfaz de MLflow:
- tabla de runs con columnas a elegir, orden y filtro con la sintaxis de MLflow
  (por ejemplo `metrics.test_roc_auc > 0.88`);
- gráficos por métrica;
- detalle de cada run con explorador de artefactos;
- comparación de runs con coordenadas paralelas, dispersión y tabla de diferencias.

El sitio está en `outputs/mlflow_web/`. También se puede abrir sin conexión, con doble clic en `index.html`.

### Interfaz de MLflow (local)

```
mlflow ui --backend-store-uri sqlite:///outputs/final/mlflow/mlflow.db
```

Esto muestra los runs con sus parámetros, métricas y etiquetas. Los artefactos (figuras y modelos) quedaron
registrados con rutas de la máquina donde se ejecutó. En otra máquina, la interfaz no los abre. Los archivos
están igual en `outputs/final/mlflow/mlflow_artifacts/`.

## Archivos no incluidos

GitHub no acepta archivos de más de 100 MB. Por eso faltan:
- `outputs/rf_baseline.joblib` y `outputs/final/rf_baseline.joblib` (Random Forest entrenado, 157 MB cada uno).
- `model.skops` del Random Forest dentro de `outputs/final/mlflow/`. Por eso ese modelo no se puede cargar desde
  MLflow.

Se regeneran al ejecutar el notebook.

## Fuente de los datos

[INDEC — Bases de datos de la EPH](https://www.indec.gob.ar/Institucional/Indec/BasesDeDatos). Los microdatos
son públicos y anónimos.

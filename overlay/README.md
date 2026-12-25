# PoE2 Overlay

Adaptação do [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2) (licença MIT) que mostra os preços das recompensas de Expedição.

## Como as atualizações funcionam

O workflow `.github/workflows/overlay-release.yml` roda uma vez por dia e a cada push no branch `overlay`:

1. pega a última versão oficial publicada;
2. junta com as mudanças deste branch (a junção não é gravada no repositório);
3. roda lint, testes e build;
4. publica o instalador em Releases, de onde o programa se atualiza.

Se algum passo falhar, nada é publicado e o GitHub avisa por e-mail.

A versão é a oficial com o último número multiplicado por 100, mais a nossa revisão: `1.0.104` vira `1.0.10401`, `1.0.10402`...

## Configuração (uma vez)

1. Crie o fork em https://github.com/Kvan7/Exiled-Exchange-2/fork
2. No fork, abra **Actions** e habilite os workflows.
3. Envie o branch, trocando `USUARIO` e `REPOSITORIO`:

       git remote add origin https://github.com/USUARIO/REPOSITORIO.git
       git push -u origin overlay

4. Em **Settings > General > Default branch**, escolha `overlay`. A execução diária só vale para o branch padrão.
5. Em **Actions > Overlay release**, habilite o workflow se for pedido e, se nenhuma execução começou com o push, use **Run workflow**.
6. Baixe o instalador em **Releases** e instale.

O GitHub pausa execuções agendadas após 60 dias sem atividade no repositório. Se isso acontecer, reabilite na mesma tela.

## Resolver um conflito

    bash overlay/merge-upstream.sh v1.0.105

Corrija os arquivos listados, teste, faça o commit da junção e o push.

## Preços no Ritual

A tecla dos preços (Alt + E) lê a tela uma vez e reconhece a janela do Ritual pelos ícones. Os ícones ficam em `renderer/public/data/ritual-icons.bin`, que não vai para o git: o GitHub gera o arquivo em cada versão, já com os itens novos. Para gerar no seu computador, depois do `npm ci`:

```
node overlay/build-icons.mjs
```

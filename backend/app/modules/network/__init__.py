"""Inteligência de rede agregada (ADR 0045).

A rede é projeção de leitura sobre partidas, lobbies e reservas já existentes:
- nenhum jogador identificado, nenhuma lista de participantes;
- nenhuma coordenada precisa, só cidade/UF;
- amostra mínima por célula, com motivo explícito quando não há dado;
- bloco pago (densidade, ocupação, "onde o jogo é mais forte") liberado apenas
  pelo entitlement de passe verificado no servidor.
"""
